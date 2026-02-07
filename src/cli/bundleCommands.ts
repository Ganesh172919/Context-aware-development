/**
 * `cad bundle|share` — Portable export/import for multi-agent handoff.
 *
 * Bundles are JSON artifacts intended to move “repository cognitive state”
 * between agents/machines without needing a server.
 *
 * Export:
 * - collects current stores (context units, registries, iterations)
 * - strips context-unit file metadata
 * - writes a stable-normalized JSON bundle
 *
 * Import:
 * - adds missing entries by ID
 * - detects conflicts when an ID exists but normalized content differs
 * - can regenerate indexes unless `--no-index` is provided
 *
 * References:
 * - Bundle schema + normalization: `src/bundle/bundleSchema.ts`
 * - Bundle format docs: `docs/SCHEMA_REFERENCE.md` (Bundles section)
 */
import { Command } from 'commander';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { CadBundleSchema, stableStringify, type CadBundle } from '../bundle/bundleSchema.js';
import { ComponentStore } from '../component-registry/componentStore.js';
import { ContextStore } from '../context-engine/contextStore.js';
import { renderContextIndexMarkdown } from '../context-engine/indexRenderer.js';
import type { ParsedContextUnit } from '../context-engine/io.js';
import { DecisionHistoryStore } from '../decision-recorder/decisionHistoryStore.js';
import { GoalStore } from '../goal-tracker/goalStore.js';
import { IterationStore } from '../iteration-memory/iterationStore.js';
import { atomicWriteFile } from '../shared/atomicWrite.js';

function stripContextMeta(unit: ParsedContextUnit): Omit<ParsedContextUnit, '__meta'> {
  const { __meta: _meta, ...rest } = unit;
  return rest;
}

async function writeContextIndex(storeRoot: string): Promise<void> {
  const store = new ContextStore({ rootDir: storeRoot });
  const units = await store.list();
  const indexPath = path.join(storeRoot, 'index.md');
  const markdown = renderContextIndexMarkdown(units, { rootDir: storeRoot });
  await store.writeFile(indexPath, markdown);
}

type ImportCounts = {
  added: number;
  skipped: number;
  conflicts: number;
};

export function createBundleCommands(): Command {
  const cmd = new Command('bundle')
    .alias('share')
    .description('Multi-agent sharing: export/import a CAD bundle (JSON)');

  cmd
    .command('export')
    .description('Export local registries to a portable JSON bundle')
    .option('--out <file>', 'Output file path', 'cad-bundle.json')
    .action(async (options: { out: string }) => {
      const ctxStore = new ContextStore({ rootDir: path.resolve(process.cwd(), 'Context') });
      const goalStore = new GoalStore();
      const decisionStore = new DecisionHistoryStore();
      const componentStore = new ComponentStore();
      const iterationStore = new IterationStore();

      const [contextUnits, goals, decisions, components, iterations] = await Promise.all([
        ctxStore.list(),
        goalStore.list(),
        decisionStore.list(),
        componentStore.list(),
        iterationStore.list()
      ]);

      const bundle: CadBundle = {
        schema_version: 1,
        generated_at: new Date().toISOString(),
        context_units: contextUnits.map((u) => stripContextMeta(u)),
        goals,
        decisions,
        components,
        iterations
      };

      const outPath = path.resolve(process.cwd(), options.out);
      await atomicWriteFile(outPath, `${JSON.stringify(bundle, null, 2)}\n`, { encoding: 'utf8' });
      process.stdout.write(`Wrote ${path.relative(process.cwd(), outPath)}\n`);
    });

  cmd
    .command('import')
    .description('Import a JSON bundle (adds missing entries; detects conflicts)')
    .requiredOption('--from <file>', 'Input bundle path')
    .option('--dry-run', 'Print what would change without writing')
    .option('--no-index', 'Do not regenerate Context/index.md or Iterations/index.md')
    .action(async (options: { from: string; dryRun?: boolean; index?: boolean }) => {
      const fromPath = path.resolve(process.cwd(), options.from);
      const raw = await fs.readFile(fromPath, 'utf8');
      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch (err) {
        process.stderr.write(
          `Invalid JSON in ${path.relative(process.cwd(), fromPath)}: ${err instanceof Error ? err.message : String(err)}\n`
        );
        process.exitCode = 1;
        return;
      }

      const parsed = CadBundleSchema.safeParse(json);
      if (!parsed.success) {
        process.stderr.write(`${parsed.error}\n`);
        process.exitCode = 1;
        return;
      }
      const bundle = parsed.data;

      const ctxStore = new ContextStore({ rootDir: path.resolve(process.cwd(), 'Context') });
      const goalStore = new GoalStore();
      const decisionStore = new DecisionHistoryStore();
      const componentStore = new ComponentStore();
      const iterationStore = new IterationStore();

      const [
        existingUnits,
        existingGoals,
        existingDecisions,
        existingComponents,
        existingIterations
      ] = await Promise.all([
        ctxStore.list(),
        goalStore.list(),
        decisionStore.list(),
        componentStore.list(),
        iterationStore.list()
      ]);

      const existingContextById = new Map(
        existingUnits.map((u) => [u.id, stableStringify(stripContextMeta(u))])
      );
      const existingGoalsById = new Map(existingGoals.map((g) => [g.id, stableStringify(g)]));
      const existingDecisionsById = new Map(
        existingDecisions.map((d) => [d.id, stableStringify(d)])
      );
      const existingComponentsById = new Map(
        existingComponents.map((c) => [c.id, stableStringify(c)])
      );
      const existingIterationsById = new Map(
        existingIterations.map((i) => [i.id, stableStringify(i)])
      );

      const ctxCounts: ImportCounts = { added: 0, skipped: 0, conflicts: 0 };
      const goalCounts: ImportCounts = { added: 0, skipped: 0, conflicts: 0 };
      const decisionCounts: ImportCounts = { added: 0, skipped: 0, conflicts: 0 };
      const componentCounts: ImportCounts = { added: 0, skipped: 0, conflicts: 0 };
      const iterationCounts: ImportCounts = { added: 0, skipped: 0, conflicts: 0 };

      const conflicts: Array<{ store: string; id: string }> = [];

      const importContext = async (): Promise<void> => {
        for (const unit of bundle.context_units ?? []) {
          const { __meta: _meta, ...withoutMeta } = unit;
          const normalized = stableStringify(withoutMeta);
          const existing = existingContextById.get(unit.id);
          if (!existing) {
            ctxCounts.added += 1;
            if (!options.dryRun) {
              await ctxStore.add(withoutMeta, { idOverride: unit.id });
            }
            continue;
          }
          if (existing === normalized) {
            ctxCounts.skipped += 1;
            continue;
          }
          ctxCounts.conflicts += 1;
          conflicts.push({ store: 'context_units', id: unit.id });
        }
      };

      const importGoals = async (): Promise<void> => {
        for (const goal of bundle.goals ?? []) {
          const normalized = stableStringify(goal);
          const existing = existingGoalsById.get(goal.id);
          if (!existing) {
            goalCounts.added += 1;
            if (!options.dryRun) {
              await goalStore.add(goal, { idOverride: goal.id });
            }
            continue;
          }
          if (existing === normalized) {
            goalCounts.skipped += 1;
            continue;
          }
          goalCounts.conflicts += 1;
          conflicts.push({ store: 'goals', id: goal.id });
        }
      };

      const importDecisions = async (): Promise<void> => {
        for (const decision of bundle.decisions ?? []) {
          const normalized = stableStringify(decision);
          const existing = existingDecisionsById.get(decision.id);
          if (!existing) {
            decisionCounts.added += 1;
            if (!options.dryRun) {
              await decisionStore.add(decision, { idOverride: decision.id });
            }
            continue;
          }
          if (existing === normalized) {
            decisionCounts.skipped += 1;
            continue;
          }
          decisionCounts.conflicts += 1;
          conflicts.push({ store: 'decisions', id: decision.id });
        }
      };

      const importComponents = async (): Promise<void> => {
        for (const comp of bundle.components ?? []) {
          const normalized = stableStringify(comp);
          const existing = existingComponentsById.get(comp.id);
          if (!existing) {
            componentCounts.added += 1;
            if (!options.dryRun) {
              await componentStore.add(comp, { idOverride: comp.id });
            }
            continue;
          }
          if (existing === normalized) {
            componentCounts.skipped += 1;
            continue;
          }
          componentCounts.conflicts += 1;
          conflicts.push({ store: 'components', id: comp.id });
        }
      };

      const importIterations = async (): Promise<void> => {
        for (const iter of bundle.iterations ?? []) {
          const normalized = stableStringify(iter);
          const existing = existingIterationsById.get(iter.id);
          if (!existing) {
            iterationCounts.added += 1;
            if (!options.dryRun) {
              await iterationStore.add(iter, { idOverride: iter.id });
            }
            continue;
          }
          if (existing === normalized) {
            iterationCounts.skipped += 1;
            continue;
          }
          iterationCounts.conflicts += 1;
          conflicts.push({ store: 'iterations', id: iter.id });
        }
      };

      await importContext();
      await importGoals();
      await importDecisions();
      await importComponents();
      await importIterations();

      const anyAdded =
        ctxCounts.added +
        goalCounts.added +
        decisionCounts.added +
        componentCounts.added +
        iterationCounts.added;
      const anyConflicts =
        ctxCounts.conflicts +
        goalCounts.conflicts +
        decisionCounts.conflicts +
        componentCounts.conflicts +
        iterationCounts.conflicts;

      if (!options.dryRun && options.index !== false) {
        if (ctxCounts.added > 0) await writeContextIndex(path.resolve(process.cwd(), 'Context'));
        if (iterationCounts.added > 0) await iterationStore.writeIndex();
      }

      process.stdout.write(
        `Context units: +${ctxCounts.added} =${ctxCounts.skipped} !${ctxCounts.conflicts}\n` +
          `Goals: +${goalCounts.added} =${goalCounts.skipped} !${goalCounts.conflicts}\n` +
          `Decisions: +${decisionCounts.added} =${decisionCounts.skipped} !${decisionCounts.conflicts}\n` +
          `Components: +${componentCounts.added} =${componentCounts.skipped} !${componentCounts.conflicts}\n` +
          `Iterations: +${iterationCounts.added} =${iterationCounts.skipped} !${iterationCounts.conflicts}\n`
      );

      if (anyConflicts > 0) {
        process.stderr.write(`Conflicts detected (${anyConflicts}):\n`);
        for (const c of conflicts) process.stderr.write(`- ${c.store}: ${c.id}\n`);
        process.exitCode = 1;
        return;
      }

      if (options.dryRun) {
        process.stdout.write(`Dry run: ${anyAdded} would be added.\n`);
      }
    });

  return cmd;
}
