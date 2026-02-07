/**
 * `cad ctx` — Context Store commands.
 *
 * Responsibilities:
 * - List/get/search/validate context units stored under `Context/`.
 * - Add/update/deprecate units from YAML “draft” files.
 * - Regenerate `Context/index.md` (generated index; checked by `cad check`).
 * - Build budgeted “context packages” for tasks/goals (`cad ctx package`).
 * - Provide deterministic semantic-ish search (`cad ctx semsearch`).
 *
 * Important constraints:
 * - Context unit files under `Context/units/` must remain YAML-only.
 * - `Context/seed_context.md` may contain a preamble only before the first `---`.
 *
 * References:
 * - Storage format: `docs/SCHEMA_REFERENCE.md`
 * - CLI reference: `docs/CLI_REFERENCE.md`
 */
import { Command } from 'commander';
import path from 'node:path';
import process from 'node:process';
import { ContextStore } from '../context-engine/contextStore.js';
import { ContextUnitDraftSchema } from '../context-engine/contextUnitSchema.js';
import { renderContextIndexMarkdown } from '../context-engine/indexRenderer.js';
import { buildContextPackage, type ContextPackageGoal } from '../context-engine/retrieval.js';
import { semanticSearchContextUnits } from '../context-engine/semanticSearch.js';
import { formatContextUnitAsYaml } from '../context-engine/serialize.js';
import { GoalStore } from '../goal-tracker/goalStore.js';
import { readYamlDocumentFile } from '../shared/yamlFile.js';

function resolveStoreRoot(providedRoot?: string): string {
  return path.resolve(process.cwd(), providedRoot ?? 'Context');
}

async function writeIndex(storeRoot: string): Promise<void> {
  const store = new ContextStore({ rootDir: storeRoot });
  const units = await store.list();
  const indexPath = path.join(storeRoot, 'index.md');
  const markdown = renderContextIndexMarkdown(units, { rootDir: storeRoot });
  await store.writeFile(indexPath, markdown);
}

export function createContextCommands(): Command {
  const cmd = new Command('ctx').description('Manage context units in Context/');

  cmd
    .command('list')
    .description('List all context units')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--json', 'Output as JSON')
    .action(async (options: { root?: string; json?: boolean }) => {
      const store = new ContextStore({ rootDir: resolveStoreRoot(options.root) });
      const units = await store.list();
      if (options.json) {
        process.stdout.write(`${JSON.stringify(units, null, 2)}\n`);
        return;
      }
      for (const unit of units) {
        process.stdout.write(
          `${unit.id}\t${unit.type}\t${unit.scope.level}\t${unit.validity.state}\t${unit.__meta.file}\n`
        );
      }
    });

  cmd
    .command('get')
    .description('Get a context unit by id')
    .argument('<id>', 'Context unit id (e.g., CTX-001)')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--json', 'Output as JSON')
    .action(async (id: string, options: { root?: string; json?: boolean }) => {
      const store = new ContextStore({ rootDir: resolveStoreRoot(options.root) });
      const unit = await store.get(id);
      if (!unit) {
        process.stderr.write(`Not found: ${id}\n`);
        process.exitCode = 1;
        return;
      }
      if (options.json) {
        process.stdout.write(`${JSON.stringify(unit, null, 2)}\n`);
        return;
      }
      process.stdout.write(`${formatContextUnitAsYaml(unit)}\n`);
    });

  cmd
    .command('validate')
    .description('Validate all context units against the schema')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .action(async (options: { root?: string }) => {
      const store = new ContextStore({ rootDir: resolveStoreRoot(options.root) });
      const { ok, errors } = await store.validate();
      if (ok) {
        process.stdout.write('OK\n');
        return;
      }
      process.stderr.write(`Validation failed (${errors.length} issues)\n`);
      for (const err of errors) {
        process.stderr.write(`- ${err}\n`);
      }
      process.exitCode = 1;
    });

  cmd
    .command('search')
    .description('Search context units (simple full-text)')
    .argument('<query>', 'Search query')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--json', 'Output as JSON')
    .action(async (query: string, options: { root?: string; json?: boolean }) => {
      const store = new ContextStore({ rootDir: resolveStoreRoot(options.root) });
      const results = await store.search(query);
      if (options.json) {
        process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);
        return;
      }
      for (const unit of results) {
        process.stdout.write(
          `${unit.id}\t${unit.type}\t${unit.scope.level}\t${unit.validity.state}\t${unit.__meta.file}\n`
        );
      }
    });

  cmd
    .command('semsearch')
    .description('Search context units (hashed embeddings; vector similarity)')
    .argument('<query>', 'Search query')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--limit <n>', 'Maximum results', '10')
    .option('--dims <n>', 'Embedding dimensions (hashed)', '512')
    .option('--include-deprecated', 'Include deprecated context units')
    .option('--json', 'Output as JSON')
    .action(
      async (
        query: string,
        options: {
          root?: string;
          limit: string;
          dims: string;
          includeDeprecated?: boolean;
          json?: boolean;
        }
      ) => {
        const store = new ContextStore({ rootDir: resolveStoreRoot(options.root) });
        const units = await store.list();

        const limit = Number.parseInt(options.limit, 10);
        const dims = Number.parseInt(options.dims, 10);
        if (!Number.isFinite(limit) || limit <= 0) {
          process.stderr.write(`Invalid --limit ${options.limit}; expected a positive integer\n`);
          process.exitCode = 1;
          return;
        }
        if (!Number.isFinite(dims) || dims <= 0) {
          process.stderr.write(`Invalid --dims ${options.dims}; expected a positive integer\n`);
          process.exitCode = 1;
          return;
        }

        const results = semanticSearchContextUnits(units, query, {
          limit,
          dims,
          includeDeprecated: options.includeDeprecated ?? false
        });

        if (options.json) {
          process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);
          return;
        }
        for (const r of results) {
          process.stdout.write(
            `${r.unit.id}\t${r.score.toFixed(3)}\t${r.unit.type}\t${r.unit.scope.level}\t${r.unit.validity.state}\t${r.summary}\n`
          );
        }
      }
    );

  cmd
    .command('add')
    .description('Add a new context unit from a YAML file')
    .requiredOption('--from <file>', 'Path to YAML file containing the context unit')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--id <id>', 'Override id (otherwise auto-assign next CTX-XXX)')
    .option('--out <file>', 'Write to a specific output file (default: Context/units/<id>.md)')
    .option('--no-index', 'Do not regenerate Context/index.md')
    .action(
      async (options: {
        from: string;
        root?: string;
        id?: string;
        out?: string;
        index?: boolean;
      }) => {
        const storeRoot = resolveStoreRoot(options.root);
        const unit = await readYamlDocumentFile(path.resolve(process.cwd(), options.from));
        const parsed = ContextUnitDraftSchema.safeParse(unit);
        if (!parsed.success) {
          process.stderr.write(`${parsed.error}\n`);
          process.exitCode = 1;
          return;
        }
        const addOptions: { idOverride?: string; outFile?: string } = {};
        if (options.id) addOptions.idOverride = options.id;
        if (options.out) addOptions.outFile = path.resolve(process.cwd(), options.out);

        const stored = await new ContextStore({ rootDir: storeRoot }).add(parsed.data, addOptions);
        process.stdout.write(`Added ${stored.id}\n`);
        if (options.index !== false) {
          await writeIndex(storeRoot);
        }
      }
    );

  cmd
    .command('update')
    .description('Replace an existing context unit from a YAML file')
    .argument('<id>', 'Context unit id (e.g., CTX-007)')
    .requiredOption('--from <file>', 'Path to YAML file containing the updated context unit')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--no-index', 'Do not regenerate Context/index.md')
    .action(async (id: string, options: { from: string; root?: string; index?: boolean }) => {
      const storeRoot = resolveStoreRoot(options.root);
      const unit = await readYamlDocumentFile(path.resolve(process.cwd(), options.from));
      const parsed = ContextUnitDraftSchema.safeParse(unit);
      if (!parsed.success) {
        process.stderr.write(`${parsed.error}\n`);
        process.exitCode = 1;
        return;
      }
      await new ContextStore({ rootDir: storeRoot }).update(id, parsed.data);
      process.stdout.write(`Updated ${id}\n`);
      if (options.index !== false) {
        await writeIndex(storeRoot);
      }
    });

  cmd
    .command('deprecate')
    .description('Mark a context unit as deprecated')
    .argument('<id>', 'Context unit id (e.g., CTX-007)')
    .requiredOption('--reviewed <date>', 'YYYY-MM-DD (validity.reviewed)')
    .requiredOption('--last-reviewed <date>', 'YYYY-MM-DD (last_reviewed)')
    .option('--reason <text>', 'Append deprecation reason to rationale')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--no-index', 'Do not regenerate Context/index.md')
    .action(
      async (
        id: string,
        options: {
          reviewed: string;
          lastReviewed: string;
          reason?: string;
          root?: string;
          index?: boolean;
        }
      ) => {
        const storeRoot = resolveStoreRoot(options.root);
        const deprecateOptions: { reviewed: string; lastReviewed: string; reason?: string } = {
          reviewed: options.reviewed,
          lastReviewed: options.lastReviewed
        };
        if (options.reason) deprecateOptions.reason = options.reason;

        await new ContextStore({ rootDir: storeRoot }).deprecate(id, deprecateOptions);
        process.stdout.write(`Deprecated ${id}\n`);
        if (options.index !== false) {
          await writeIndex(storeRoot);
        }
      }
    );

  cmd
    .command('index')
    .description('Regenerate Context/index.md from stored context units')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .action(async (options: { root?: string }) => {
      const storeRoot = resolveStoreRoot(options.root);
      await writeIndex(storeRoot);
      process.stdout.write(
        `Wrote ${path.relative(process.cwd(), path.join(storeRoot, 'index.md'))}\n`
      );
    });

  cmd
    .command('package')
    .description('Build a minimal, budgeted context package for a task/goal')
    .argument('[task]', 'Task description (optional)')
    .option('--task <text>', 'Task description (overrides positional argument)')
    .option('--goal <id...>', 'Goal ids to anchor retrieval (default: active goals)', [])
    .option(
      '--goal-file <path>',
      'Goals registry path (default: agent-cognition-research/registries/goals_registry.md)'
    )
    .option('--component <id...>', 'Component ids to anchor retrieval', [])
    .option('--layer <n>', 'Retrieval depth (1-4)', '3')
    .option('--budget <chars>', 'Character budget (applies to YAML size)', '4000')
    .option('--max-units <n>', 'Maximum units to include', '20')
    .option('--include-deprecated', 'Include deprecated context units')
    .option('--format <fmt>', 'Output format: summary|ids|yaml', 'summary')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--json', 'Output as JSON')
    .action(
      async (
        taskArg: string | undefined,
        options: {
          task?: string;
          goal: string[];
          goalFile?: string;
          component: string[];
          layer: string;
          budget: string;
          maxUnits: string;
          includeDeprecated?: boolean;
          format: string;
          root?: string;
          json?: boolean;
        }
      ) => {
        const storeRoot = resolveStoreRoot(options.root);
        const ctxStore = new ContextStore({ rootDir: storeRoot });
        const units = await ctxStore.list();

        const goalStore = new GoalStore(
          options.goalFile ? { registryPath: options.goalFile } : undefined
        );
        let selectedGoals: ContextPackageGoal[] = [];
        if (options.goal.length > 0) {
          for (const goalId of options.goal) {
            const goal = await goalStore.get(goalId);
            if (!goal) {
              process.stderr.write(`Goal not found: ${goalId}\n`);
              process.exitCode = 1;
              return;
            }
            selectedGoals.push({
              id: goal.id,
              statement: goal.statement,
              related_context: goal.related_context
            });
          }
        } else {
          const allGoals = await goalStore.list();
          selectedGoals = allGoals
            .filter((g) => g.status === 'active')
            .map((g) => ({ id: g.id, statement: g.statement, related_context: g.related_context }));
        }

        const layer = Number.parseInt(options.layer, 10);
        const budgetChars = Number.parseInt(options.budget, 10);
        const maxUnits = Number.parseInt(options.maxUnits, 10);

        if (!Number.isFinite(layer) || layer < 1 || layer > 4) {
          process.stderr.write(`Invalid --layer ${options.layer}; expected 1..4\n`);
          process.exitCode = 1;
          return;
        }
        if (!Number.isFinite(budgetChars) || budgetChars <= 0) {
          process.stderr.write(`Invalid --budget ${options.budget}; expected a positive integer\n`);
          process.exitCode = 1;
          return;
        }
        if (!Number.isFinite(maxUnits) || maxUnits <= 0) {
          process.stderr.write(
            `Invalid --max-units ${options.maxUnits}; expected a positive integer\n`
          );
          process.exitCode = 1;
          return;
        }

        const taskRaw = (options.task ?? taskArg)?.trim();
        const task = taskRaw && taskRaw.length > 0 ? taskRaw : undefined;

        const pkg = buildContextPackage({
          units,
          ...(task ? { task } : {}),
          goals: selectedGoals,
          components: options.component,
          layer,
          budgetChars,
          maxUnits,
          includeDeprecated: options.includeDeprecated ?? false
        });

        if (pkg.missing_context_ids.length > 0) {
          process.stderr.write(
            `Warning: missing context ids referenced by goals: ${pkg.missing_context_ids.join(', ')}\n`
          );
        }

        if (options.json) {
          process.stdout.write(`${JSON.stringify(pkg, null, 2)}\n`);
          return;
        }

        const fmt = options.format.trim().toLowerCase();
        if (fmt === 'ids') {
          for (const u of pkg.units) process.stdout.write(`${u.unit.id}\n`);
          return;
        }

        if (fmt === 'yaml') {
          for (const u of pkg.units) {
            process.stdout.write(`---\n${formatContextUnitAsYaml(u.unit)}\n`);
          }
          return;
        }

        if (fmt !== 'summary') {
          process.stderr.write(`Invalid --format ${options.format}; expected summary|ids|yaml\n`);
          process.exitCode = 1;
          return;
        }

        if (pkg.task) process.stdout.write(`Task: ${pkg.task}\n`);
        if (pkg.goals.length > 0)
          process.stdout.write(`Goals: ${pkg.goals.map((g) => g.id).join(', ')}\n`);
        if (pkg.components.length > 0)
          process.stdout.write(`Components: ${pkg.components.join(', ')}\n`);
        process.stdout.write(
          `Budget: ${pkg.budget.used}/${pkg.budget.chars} chars (YAML), Units: ${pkg.units.length}${pkg.truncated ? ' (truncated)' : ''}\n`
        );
        process.stdout.write('Return:\n');
        for (const entry of pkg.units) {
          const why = entry.why.length > 0 ? entry.why.join('; ') : 'matched';
          process.stdout.write(
            `- ${entry.unit.id}: ${entry.summary} (${entry.unit.type}) - ${why}\n`
          );
        }
      }
    );

  return cmd;
}
