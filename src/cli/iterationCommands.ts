/**
 * `cad iter|iteration` — Iteration Memory commands.
 *
 * Iterations are stored as one YAML document per file under `Iterations/units/`,
 * with a generated index at `Iterations/index.md`.
 *
 * Responsibilities:
 * - start/end/list/get iterations
 * - validate the iteration store (including “only one in_progress” invariant)
 * - regenerate the index
 * - optionally capture git metadata (HEAD, porcelain status) for reproducibility
 *
 * References:
 * - Iteration schema: `src/iteration-memory/iterationSchema.ts`
 * - Iteration index renderer: `src/iteration-memory/indexRenderer.ts`
 */
import { Command } from 'commander';
import path from 'node:path';
import process from 'node:process';
import { IterationDraftSchema } from '../iteration-memory/iterationSchema.js';
import { IterationStore } from '../iteration-memory/iterationStore.js';
import { generateContextSuggestionBatch } from '../context-engine/contextSuggestion.js';
import { GoalStore } from '../goal-tracker/goalStore.js';
import { readYamlDocumentFile, stringifyYaml } from '../shared/yamlFile.js';
import { tryGetGitHead, tryGetGitStatusPorcelain } from '../shared/git.js';
import {
  resolveProjectLayout,
  resolvePathFromProjectRoot,
  type ProjectLayout
} from '../runtime/projectLayout.js';

function today(): string {
  // Use local date for now; consistent with other registries using YYYY-MM-DD.
  return new Date().toISOString().slice(0, 10);
}

function filesFromPorcelain(porcelain: string[]): string[] {
  const files: string[] = [];
  for (const line of porcelain) {
    const file = line.slice(3).trim();
    if (file) files.push(file);
  }
  return [...new Set(files)].sort();
}

function resolveIterationsRoot(layout: ProjectLayout, providedRoot?: string): string {
  if (providedRoot) return resolvePathFromProjectRoot(layout.projectRoot, providedRoot);
  return layout.iterationsRoot;
}

export function createIterationCommands(): Command {
  const cmd = new Command('iter')
    .alias('iteration')
    .description('Iteration memory (records + index)');

  cmd
    .command('list')
    .description('List iterations')
    .option('--root <path>', 'Iterations root (default: ./Iterations)')
    .option('--json', 'Output as JSON')
    .action(async (options: { root?: string; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const store = new IterationStore({ rootDir: resolveIterationsRoot(layout, options.root) });
      const records = await store.list();
      if (options.json) {
        process.stdout.write(`${JSON.stringify(records, null, 2)}\n`);
        return;
      }
      for (const r of records) {
        process.stdout.write(
          `${r.id}\t${r.status}\t${r.timestamps.started}\t${r.timestamps.completed ?? ''}\t${r.objective}\n`
        );
      }
    });

  cmd
    .command('get')
    .description('Get an iteration record by id')
    .argument('<id>', 'Iteration id (e.g., ITER-001)')
    .option('--root <path>', 'Iterations root (default: ./Iterations)')
    .option('--json', 'Output as JSON')
    .action(async (id: string, options: { root?: string; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const store = new IterationStore({ rootDir: resolveIterationsRoot(layout, options.root) });
      const record = await store.get(id);
      if (!record) {
        process.stderr.write(`Not found: ${id}\n`);
        process.exitCode = 1;
        return;
      }
      if (options.json) {
        process.stdout.write(`${JSON.stringify(record, null, 2)}\n`);
        return;
      }
      process.stdout.write(`${stringifyYaml(record)}\n`);
    });

  cmd
    .command('validate')
    .description('Validate iteration records (schema + single in_progress)')
    .option('--root <path>', 'Iterations root (default: ./Iterations)')
    .action(async (options: { root?: string }) => {
      const layout = await resolveProjectLayout();
      const store = new IterationStore({ rootDir: resolveIterationsRoot(layout, options.root) });
      const { ok, errors } = await store.validate();
      if (ok) {
        process.stdout.write('OK\n');
        return;
      }
      process.stderr.write(`Validation failed (${errors.length} issues)\n`);
      for (const err of errors) process.stderr.write(`- ${err}\n`);
      process.exitCode = 1;
    });

  cmd
    .command('index')
    .description('Regenerate Iterations/index.md')
    .option('--root <path>', 'Iterations root (default: ./Iterations)')
    .action(async (options: { root?: string }) => {
      const layout = await resolveProjectLayout();
      const store = new IterationStore({ rootDir: resolveIterationsRoot(layout, options.root) });
      const records = await store.list();
      await store.writeIndex(records);
      const indexPath = path.join(store.rootDir, 'index.md');
      process.stdout.write(`Wrote ${path.relative(layout.projectRoot, indexPath)}\n`);
    });

  cmd
    .command('start')
    .description('Start a new iteration record (auto-captures git snapshot)')
    .requiredOption('--objective <text>', 'Iteration objective')
    .option('--root <path>', 'Iterations root (default: ./Iterations)')
    .option('--goal <id...>', 'Goal ids served (repeatable)', [])
    .option('--component <id...>', 'Component ids touched (repeatable)', [])
    .option('--tag <tag...>', 'Tags (repeatable)', [])
    .option('--notes <text>', 'Optional notes')
    .option('--no-index', 'Do not regenerate Iterations/index.md')
    .action(
      async (options: {
        objective: string;
        root?: string;
        goal: string[];
        component: string[];
        tag: string[];
        notes?: string;
        index?: boolean;
      }) => {
        const layout = await resolveProjectLayout();
        const store = new IterationStore({ rootDir: resolveIterationsRoot(layout, options.root) });
        const head = await tryGetGitHead(layout.projectRoot);
        const status = await tryGetGitStatusPorcelain(layout.projectRoot);

        const recordDraft = IterationDraftSchema.parse({
          objective: options.objective,
          status: 'in_progress',
          goals_served: options.goal,
          decisions_created: [],
          components_touched: options.component,
          context_updated: [],
          start_state:
            head || status
              ? { git: { head: head ?? 'unknown', status_porcelain: status ?? [] } }
              : { git: undefined },
          changes: { files: status ? filesFromPorcelain(status) : [] },
          timestamps: { started: today() },
          notes: options.notes,
          tags: options.tag
        });

        const created = await store.add(recordDraft);
        if (options.index !== false) {
          await store.writeIndex();
        }
        process.stdout.write(`Started ${created.id}\n`);
      }
    );

  cmd
    .command('end')
    .description('Complete an iteration record (auto-captures git snapshot)')
    .argument('<id>', 'Iteration id (e.g., ITER-001)')
    .requiredOption('--success <true|false>', 'Whether the iteration succeeded')
    .option('--root <path>', 'Iterations root (default: ./Iterations)')
    .option('--decision <id...>', 'Decision ids created (repeatable)', [])
    .option('--context <id...>', 'Context ids updated (repeatable)', [])
    .option('--notes <text>', 'Optional notes')
    .option(
      '--suggest-context',
      'Generate proactive context suggestions from current git diff (does not mutate Context/)'
    )
    .option('--no-index', 'Do not regenerate Iterations/index.md')
    .action(
      async (
        id: string,
        options: {
          root?: string;
          success: string;
          decision: string[];
          context: string[];
          notes?: string;
          suggestContext?: boolean;
          index?: boolean;
        }
      ) => {
        const layout = await resolveProjectLayout();
        const store = new IterationStore({ rootDir: resolveIterationsRoot(layout, options.root) });
        const existing = await store.get(id);
        if (!existing) {
          process.stderr.write(`Not found: ${id}\n`);
          process.exitCode = 1;
          return;
        }
        if (existing.status !== 'in_progress') {
          process.stderr.write(`Cannot end ${id}: status is ${existing.status}\n`);
          process.exitCode = 1;
          return;
        }

        const head = await tryGetGitHead(layout.projectRoot);
        const status = await tryGetGitStatusPorcelain(layout.projectRoot);

        const success = options.success.trim().toLowerCase() === 'true';

        const nextDraft = IterationDraftSchema.parse({
          ...existing,
          status: 'completed',
          decisions_created: [
            ...new Set([...existing.decisions_created, ...options.decision])
          ].sort(),
          context_updated: [...new Set([...existing.context_updated, ...options.context])].sort(),
          changes: { files: status ? filesFromPorcelain(status) : existing.changes.files },
          end_state:
            head || status
              ? { git: { head: head ?? 'unknown', status_porcelain: status ?? [] } }
              : undefined,
          outcome: { success, unexpected_results: existing.outcome?.unexpected_results ?? [] },
          timestamps: { ...existing.timestamps, completed: today() },
          notes: options.notes ?? existing.notes
        });

        await store.update(id, nextDraft);
        if (options.index !== false) {
          await store.writeIndex();
        }
        process.stdout.write(`Completed ${id}\n`);

        if (options.suggestContext) {
          const activeGoalRelatedContext = await new GoalStore({
            registryPath: path.join(layout.registriesRoot, 'goals_registry.md')
          })
            .list()
            .then((goals) =>
              [
                ...new Set(
                  goals
                    .filter((goal) => goal.status === 'active')
                    .flatMap((goal) => goal.related_context)
                )
              ]
                .filter((contextId) => contextId.trim().length > 0)
                .sort((left, right) => left.localeCompare(right))
            )
            .catch(() => []);
          const batch = await generateContextSuggestionBatch({
            fromDiff: true,
            projectRoot: layout.projectRoot,
            activeGoalRelatedContext
          });
          process.stdout.write(
            `Generated ${batch.suggestions.length} context suggestion(s) from current changes.\n`
          );
          for (const item of batch.suggestions) {
            process.stdout.write(`- ${item.id}\t${item.reason}\t${item.title}\n`);
            process.stdout.write(`  apply: cad ctx suggest apply ${item.id}\n`);
          }
        }
      }
    );

  cmd
    .command('add')
    .description('Add an iteration record from a YAML file')
    .requiredOption('--from <file>', 'Path to YAML file containing the iteration record')
    .option('--root <path>', 'Iterations root (default: ./Iterations)')
    .option('--id <id>', 'Override id (otherwise auto-assign next ITER-XXX)')
    .option('--no-index', 'Do not regenerate Iterations/index.md')
    .action(async (options: { from: string; root?: string; id?: string; index?: boolean }) => {
      const layout = await resolveProjectLayout();
      const store = new IterationStore({ rootDir: resolveIterationsRoot(layout, options.root) });
      const raw = await readYamlDocumentFile(path.resolve(process.cwd(), options.from));
      const parsed = IterationDraftSchema.safeParse(raw);
      if (!parsed.success) {
        process.stderr.write(`${parsed.error}\n`);
        process.exitCode = 1;
        return;
      }
      const addOptions: { idOverride?: string } = {};
      if (options.id) addOptions.idOverride = options.id;
      const created = await store.add(parsed.data, addOptions);
      if (options.index !== false) await store.writeIndex();
      process.stdout.write(`Added ${created.id}\n`);
    });

  return cmd;
}
