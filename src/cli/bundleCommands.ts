/**
 * `cad bundle|share` — Portable export/import/diff for multi-agent handoff.
 */
import { Command } from 'commander';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import {
  buildBundleConflictEntry,
  buildBundleConflictReport,
  normalizeBundleValue,
  type BundleConflictEntry,
  type BundleConflictReport,
  type BundleConflictStrategy,
  type BundleStoreName
} from '../bundle/bundleDiff.js';
import { CadBundleSchema, stableStringify, type CadBundle } from '../bundle/bundleSchema.js';
import { ComponentStore } from '../component-registry/componentStore.js';
import { ContextStore } from '../context-engine/contextStore.js';
import { renderContextIndexMarkdown } from '../context-engine/indexRenderer.js';
import type { ParsedContextUnit } from '../context-engine/io.js';
import { DecisionHistoryStore } from '../decision-recorder/decisionHistoryStore.js';
import { GoalStore } from '../goal-tracker/goalStore.js';
import { InvariantStore } from '../invariant-guardian/invariantStore.js';
import { IterationStore } from '../iteration-memory/iterationStore.js';
import { atomicWriteFile } from '../shared/atomicWrite.js';
import { resolveProjectLayout, resolvePathFromProjectRoot } from '../runtime/projectLayout.js';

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
  updated: number;
  skipped: number;
  conflicts: number;
};

type StoreComparisonResult<TLocal, TIncoming extends { id: string }> = {
  additions: TIncoming[];
  incomingConflicts: Array<{ id: string; local: TLocal; incoming: TIncoming }>;
  counts: ImportCounts;
  conflicts: BundleConflictEntry[];
};

function parseConflictStrategy(raw: string | undefined): BundleConflictStrategy {
  const value = (raw ?? 'fail').trim().toLowerCase();
  if (value === 'error') return 'fail';
  if (value === 'fail' || value === 'keep-local' || value === 'keep-incoming') return value;
  throw new Error(
    `Invalid conflict strategy ${String(raw)}; expected fail|error|keep-local|keep-incoming`
  );
}

async function readBundleFromPath(bundlePath: string, baseDir: string): Promise<CadBundle> {
  const raw = await fs.readFile(bundlePath, 'utf8');
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (err) {
    throw new Error(
      `Invalid JSON in ${path.relative(baseDir, bundlePath)}: ${err instanceof Error ? err.message : String(err)}`
    );
  }
  const parsed = CadBundleSchema.safeParse(json);
  if (!parsed.success) {
    throw new Error(String(parsed.error));
  }
  return parsed.data;
}

function compareStoreEntries<
  TLocal extends { id: string },
  TIncoming extends { id: string }
>(options: {
  store: BundleStoreName;
  existing: TLocal[];
  incoming: TIncoming[];
  normalizeLocal: (entry: TLocal) => unknown;
  normalizeIncoming: (entry: TIncoming) => unknown;
}): StoreComparisonResult<TLocal, TIncoming> {
  const additions: TIncoming[] = [];
  const incomingConflicts: Array<{ id: string; local: TLocal; incoming: TIncoming }> = [];
  const conflicts: BundleConflictEntry[] = [];
  const existingById = new Map(options.existing.map((entry) => [entry.id, entry]));
  const counts: ImportCounts = { added: 0, updated: 0, skipped: 0, conflicts: 0 };

  const incomingSorted = options.incoming.slice().sort((a, b) => a.id.localeCompare(b.id));
  for (const incoming of incomingSorted) {
    const local = existingById.get(incoming.id);
    if (!local) {
      additions.push(incoming);
      counts.added += 1;
      continue;
    }

    const localNormalized = normalizeBundleValue(options.normalizeLocal(local));
    const incomingNormalized = normalizeBundleValue(options.normalizeIncoming(incoming));
    if (stableStringify(localNormalized) === stableStringify(incomingNormalized)) {
      counts.skipped += 1;
      continue;
    }

    counts.conflicts += 1;
    incomingConflicts.push({ id: incoming.id, local, incoming });
    conflicts.push(
      buildBundleConflictEntry({
        store: options.store,
        id: incoming.id,
        local: localNormalized,
        incoming: incomingNormalized
      })
    );
  }

  return { additions, incomingConflicts, counts, conflicts };
}

async function writeConflictReportIfRequested(options: {
  report: BundleConflictReport;
  outPath?: string;
}): Promise<void> {
  if (!options.outPath) return;
  await fs.mkdir(path.dirname(options.outPath), { recursive: true });
  await atomicWriteFile(options.outPath, `${JSON.stringify(options.report, null, 2)}\n`, {
    encoding: 'utf8'
  });
}

function renderImportCounts(label: string, counts: ImportCounts): string {
  return `${label}: +${counts.added} ~${counts.updated} =${counts.skipped} !${counts.conflicts}`;
}

export function createBundleCommands(): Command {
  const cmd = new Command('bundle')
    .alias('share')
    .description('Multi-agent sharing: export/import/diff CAD bundles (JSON)');

  cmd
    .command('export')
    .description('Export local registries to a portable JSON bundle')
    .option('--out <file>', 'Output file path', 'cad-bundle.json')
    .action(async (options: { out: string }) => {
      const layout = await resolveProjectLayout();
      const ctxStore = new ContextStore({ rootDir: layout.contextRoot });
      const goalStore = new GoalStore({
        registryPath: path.join(layout.registriesRoot, 'goals_registry.md')
      });
      const invariantStore = new InvariantStore({
        registryPath: path.join(layout.registriesRoot, 'invariants_registry.md')
      });
      const decisionStore = new DecisionHistoryStore({
        historyPath: path.join(layout.registriesRoot, 'decision_history.md')
      });
      const componentStore = new ComponentStore({
        registryPath: path.join(layout.registriesRoot, 'component_registry.md')
      });
      const iterationStore = new IterationStore({ rootDir: layout.iterationsRoot });

      const [contextUnits, goals, invariants, decisions, components, iterations] =
        await Promise.all([
          ctxStore.list(),
          goalStore.list(),
          invariantStore.list(),
          decisionStore.list(),
          componentStore.list(),
          iterationStore.list()
        ]);

      const bundle: CadBundle = {
        schema_version: 1,
        generated_at: new Date().toISOString(),
        context_units: contextUnits.map((u) => stripContextMeta(u)),
        goals,
        invariants,
        decisions,
        components,
        iterations
      };

      const outPath = resolvePathFromProjectRoot(layout.projectRoot, options.out);
      await atomicWriteFile(outPath, `${JSON.stringify(bundle, null, 2)}\n`, { encoding: 'utf8' });
      process.stdout.write(`Wrote ${path.relative(layout.projectRoot, outPath)}\n`);
    });

  cmd
    .command('diff')
    .description('Diff a bundle against local stores and output structured conflicts')
    .requiredOption('--from <file>', 'Input bundle path')
    .option('--out <file>', 'Write structured conflict report to file')
    .option('--json', 'Print structured conflict report as JSON')
    .action(async (options: { from: string; out?: string; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const fromPath = resolvePathFromProjectRoot(layout.projectRoot, options.from);
      const bundle = await readBundleFromPath(fromPath, layout.projectRoot);

      const ctxStore = new ContextStore({ rootDir: layout.contextRoot });
      const goalStore = new GoalStore({
        registryPath: path.join(layout.registriesRoot, 'goals_registry.md')
      });
      const invariantStore = new InvariantStore({
        registryPath: path.join(layout.registriesRoot, 'invariants_registry.md')
      });
      const decisionStore = new DecisionHistoryStore({
        historyPath: path.join(layout.registriesRoot, 'decision_history.md')
      });
      const componentStore = new ComponentStore({
        registryPath: path.join(layout.registriesRoot, 'component_registry.md')
      });
      const iterationStore = new IterationStore({ rootDir: layout.iterationsRoot });

      const [
        existingUnits,
        existingGoals,
        existingInvariants,
        existingDecisions,
        existingComponents,
        existingIterations
      ] = await Promise.all([
        ctxStore.list(),
        goalStore.list(),
        invariantStore.list(),
        decisionStore.list(),
        componentStore.list(),
        iterationStore.list()
      ]);

      const contextComparison = compareStoreEntries({
        store: 'context_units',
        existing: existingUnits,
        incoming: bundle.context_units ?? [],
        normalizeLocal: (unit) => stripContextMeta(unit),
        normalizeIncoming: (unit) => unit
      });
      const goalComparison = compareStoreEntries({
        store: 'goals',
        existing: existingGoals,
        incoming: bundle.goals ?? [],
        normalizeLocal: (goal) => goal,
        normalizeIncoming: (goal) => goal
      });
      const invariantComparison = compareStoreEntries({
        store: 'invariants',
        existing: existingInvariants,
        incoming: bundle.invariants ?? [],
        normalizeLocal: (inv) => inv,
        normalizeIncoming: (inv) => inv
      });
      const decisionComparison = compareStoreEntries({
        store: 'decisions',
        existing: existingDecisions,
        incoming: bundle.decisions ?? [],
        normalizeLocal: (decision) => decision,
        normalizeIncoming: (decision) => decision
      });
      const componentComparison = compareStoreEntries({
        store: 'components',
        existing: existingComponents,
        incoming: bundle.components ?? [],
        normalizeLocal: (component) => component,
        normalizeIncoming: (component) => component
      });
      const iterationComparison = compareStoreEntries({
        store: 'iterations',
        existing: existingIterations,
        incoming: bundle.iterations ?? [],
        normalizeLocal: (iteration) => iteration,
        normalizeIncoming: (iteration) => iteration
      });

      const report = buildBundleConflictReport({
        sourceBundle: path.relative(layout.projectRoot, fromPath).replaceAll('\\', '/'),
        conflicts: [
          ...contextComparison.conflicts,
          ...goalComparison.conflicts,
          ...invariantComparison.conflicts,
          ...decisionComparison.conflicts,
          ...componentComparison.conflicts,
          ...iterationComparison.conflicts
        ]
      });
      const conflictOutPath = options.out
        ? resolvePathFromProjectRoot(layout.projectRoot, options.out)
        : undefined;
      await writeConflictReportIfRequested({
        report,
        ...(conflictOutPath ? { outPath: conflictOutPath } : {})
      });

      if (options.json) {
        process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
      } else {
        process.stdout.write(
          `Conflicts: ${report.conflict_count} (context_units=${report.counts_by_store.context_units}, goals=${report.counts_by_store.goals}, invariants=${report.counts_by_store.invariants}, decisions=${report.counts_by_store.decisions}, components=${report.counts_by_store.components}, iterations=${report.counts_by_store.iterations})\n`
        );
        for (const conflict of report.conflicts) {
          const paths = conflict.diff.map((entry) => entry.path);
          const top = paths.slice(0, 5);
          const suffix = paths.length > top.length ? ' …' : '';
          process.stdout.write(
            `- ${conflict.store}: ${conflict.id} changes=${conflict.diff.length} paths=${top.join(', ')}${suffix}\n`
          );
        }
        if (conflictOutPath) {
          process.stdout.write(`Wrote ${path.relative(layout.projectRoot, conflictOutPath)}\n`);
        }
      }
    });

  cmd
    .command('import')
    .description('Import a JSON bundle with deterministic conflict handling')
    .requiredOption('--from <file>', 'Input bundle path')
    .option('--dry-run', 'Print what would change without writing')
    .option('--conflicts-out <file>', 'Write structured conflict report to file')
    .option(
      '--conflict-strategy <strategy>',
      'Conflict strategy: fail|keep-local|keep-incoming',
      'fail'
    )
    .option(
      '--on-conflict <policy>',
      'Alias for --conflict-strategy: error|keep-local|keep-incoming'
    )
    .option('--no-index', 'Do not regenerate Context/index.md or Iterations/index.md')
    .action(
      async (options: {
        from: string;
        dryRun?: boolean;
        conflictsOut?: string;
        conflictStrategy?: string;
        onConflict?: string;
        index?: boolean;
      }) => {
        const layout = await resolveProjectLayout();
        const fromPath = resolvePathFromProjectRoot(layout.projectRoot, options.from);
        const bundle = await readBundleFromPath(fromPath, layout.projectRoot);
        const conflictStrategy = parseConflictStrategy(
          options.onConflict ?? options.conflictStrategy
        );

        const ctxStore = new ContextStore({ rootDir: layout.contextRoot });
        const goalStore = new GoalStore({
          registryPath: path.join(layout.registriesRoot, 'goals_registry.md')
        });
        const invariantStore = new InvariantStore({
          registryPath: path.join(layout.registriesRoot, 'invariants_registry.md')
        });
        const decisionStore = new DecisionHistoryStore({
          historyPath: path.join(layout.registriesRoot, 'decision_history.md')
        });
        const componentStore = new ComponentStore({
          registryPath: path.join(layout.registriesRoot, 'component_registry.md')
        });
        const iterationStore = new IterationStore({ rootDir: layout.iterationsRoot });

        const [
          existingUnits,
          existingGoals,
          existingInvariants,
          existingDecisions,
          existingComponents,
          existingIterations
        ] = await Promise.all([
          ctxStore.list(),
          goalStore.list(),
          invariantStore.list(),
          decisionStore.list(),
          componentStore.list(),
          iterationStore.list()
        ]);

        const contextComparison = compareStoreEntries({
          store: 'context_units',
          existing: existingUnits,
          incoming: bundle.context_units ?? [],
          normalizeLocal: (unit) => stripContextMeta(unit),
          normalizeIncoming: (unit) => unit
        });
        const goalComparison = compareStoreEntries({
          store: 'goals',
          existing: existingGoals,
          incoming: bundle.goals ?? [],
          normalizeLocal: (goal) => goal,
          normalizeIncoming: (goal) => goal
        });
        const invariantComparison = compareStoreEntries({
          store: 'invariants',
          existing: existingInvariants,
          incoming: bundle.invariants ?? [],
          normalizeLocal: (inv) => inv,
          normalizeIncoming: (inv) => inv
        });
        const decisionComparison = compareStoreEntries({
          store: 'decisions',
          existing: existingDecisions,
          incoming: bundle.decisions ?? [],
          normalizeLocal: (decision) => decision,
          normalizeIncoming: (decision) => decision
        });
        const componentComparison = compareStoreEntries({
          store: 'components',
          existing: existingComponents,
          incoming: bundle.components ?? [],
          normalizeLocal: (component) => component,
          normalizeIncoming: (component) => component
        });
        const iterationComparison = compareStoreEntries({
          store: 'iterations',
          existing: existingIterations,
          incoming: bundle.iterations ?? [],
          normalizeLocal: (iteration) => iteration,
          normalizeIncoming: (iteration) => iteration
        });

        const report = buildBundleConflictReport({
          sourceBundle: path.relative(layout.projectRoot, fromPath).replaceAll('\\', '/'),
          conflicts: [
            ...contextComparison.conflicts,
            ...goalComparison.conflicts,
            ...invariantComparison.conflicts,
            ...decisionComparison.conflicts,
            ...componentComparison.conflicts,
            ...iterationComparison.conflicts
          ]
        });
        const conflictsOutPath = options.conflictsOut
          ? resolvePathFromProjectRoot(layout.projectRoot, options.conflictsOut)
          : undefined;
        await writeConflictReportIfRequested({
          report,
          ...(conflictsOutPath ? { outPath: conflictsOutPath } : {})
        });

        const countsByStore = {
          context_units: { ...contextComparison.counts },
          goals: { ...goalComparison.counts },
          invariants: { ...invariantComparison.counts },
          decisions: { ...decisionComparison.counts },
          components: { ...componentComparison.counts },
          iterations: { ...iterationComparison.counts }
        };
        if (conflictStrategy === 'keep-incoming') {
          countsByStore.context_units.updated = contextComparison.incomingConflicts.length;
          countsByStore.goals.updated = goalComparison.incomingConflicts.length;
          countsByStore.invariants.updated = invariantComparison.incomingConflicts.length;
          countsByStore.decisions.updated = decisionComparison.incomingConflicts.length;
          countsByStore.components.updated = componentComparison.incomingConflicts.length;
          countsByStore.iterations.updated = iterationComparison.incomingConflicts.length;
        } else if (conflictStrategy === 'keep-local') {
          countsByStore.context_units.skipped += contextComparison.incomingConflicts.length;
          countsByStore.goals.skipped += goalComparison.incomingConflicts.length;
          countsByStore.invariants.skipped += invariantComparison.incomingConflicts.length;
          countsByStore.decisions.skipped += decisionComparison.incomingConflicts.length;
          countsByStore.components.skipped += componentComparison.incomingConflicts.length;
          countsByStore.iterations.skipped += iterationComparison.incomingConflicts.length;
        }

        process.stdout.write(
          `${renderImportCounts('Context units', countsByStore.context_units)}\n` +
            `${renderImportCounts('Goals', countsByStore.goals)}\n` +
            `${renderImportCounts('Invariants', countsByStore.invariants)}\n` +
            `${renderImportCounts('Decisions', countsByStore.decisions)}\n` +
            `${renderImportCounts('Components', countsByStore.components)}\n` +
            `${renderImportCounts('Iterations', countsByStore.iterations)}\n`
        );

        if (report.conflict_count > 0 && conflictStrategy === 'fail') {
          process.stderr.write(`Conflicts detected (${report.conflict_count}):\n`);
          for (const conflict of report.conflicts) {
            process.stderr.write(`- ${conflict.store}: ${conflict.id}\n`);
          }
          process.exitCode = 1;
          return;
        }

        if (options.dryRun) {
          const wouldAdd =
            contextComparison.additions.length +
            goalComparison.additions.length +
            invariantComparison.additions.length +
            decisionComparison.additions.length +
            componentComparison.additions.length +
            iterationComparison.additions.length;
          const wouldUpdate =
            conflictStrategy === 'keep-incoming'
              ? contextComparison.incomingConflicts.length +
                goalComparison.incomingConflicts.length +
                invariantComparison.incomingConflicts.length +
                decisionComparison.incomingConflicts.length +
                componentComparison.incomingConflicts.length +
                iterationComparison.incomingConflicts.length
              : 0;
          process.stdout.write(
            `Dry run: ${wouldAdd} would be added, ${wouldUpdate} would be updated.\n`
          );
          return;
        }

        for (const entry of contextComparison.additions) {
          await ctxStore.add(entry, { idOverride: entry.id });
        }
        for (const entry of goalComparison.additions) {
          await goalStore.add(entry, { idOverride: entry.id });
        }
        for (const entry of invariantComparison.additions) {
          await invariantStore.add(entry, { idOverride: entry.id });
        }
        for (const entry of decisionComparison.additions) {
          await decisionStore.add(entry, { idOverride: entry.id });
        }
        for (const entry of componentComparison.additions) {
          await componentStore.add(entry, { idOverride: entry.id });
        }
        for (const entry of iterationComparison.additions) {
          await iterationStore.add(entry, { idOverride: entry.id });
        }

        if (conflictStrategy === 'keep-incoming') {
          for (const entry of contextComparison.incomingConflicts) {
            await ctxStore.update(entry.id, entry.incoming);
          }
          for (const entry of goalComparison.incomingConflicts) {
            await goalStore.update(entry.id, entry.incoming);
          }
          for (const entry of invariantComparison.incomingConflicts) {
            await invariantStore.update(entry.id, entry.incoming);
          }
          for (const entry of decisionComparison.incomingConflicts) {
            await decisionStore.update(entry.id, entry.incoming);
          }
          for (const entry of componentComparison.incomingConflicts) {
            await componentStore.update(entry.id, entry.incoming);
          }
          for (const entry of iterationComparison.incomingConflicts) {
            await iterationStore.update(entry.id, entry.incoming);
          }
        }

        if (options.index !== false) {
          const contextMutated =
            contextComparison.additions.length > 0 ||
            (conflictStrategy === 'keep-incoming' &&
              contextComparison.incomingConflicts.length > 0);
          const iterationMutated =
            iterationComparison.additions.length > 0 ||
            (conflictStrategy === 'keep-incoming' &&
              iterationComparison.incomingConflicts.length > 0);
          if (contextMutated) {
            await writeContextIndex(layout.contextRoot);
          }
          if (iterationMutated) {
            await iterationStore.writeIndex();
          }
        }
      }
    );

  return cmd;
}
