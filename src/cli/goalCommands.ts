/**
 * `cad goal` — Goal Tracker commands.
 *
 * Goals are stored in a machine-parsed registry:
 * - `agent-cognition-research/registries/goals_registry.md`
 * - YAML list inside a code fence under the heading `## Current Goals`
 *
 * Responsibilities:
 * - list/get/add/update goals (via YAML draft files)
 * - validate the registry against schema and invariants (hierarchy + alignment)
 *
 * References:
 * - Goal schema: `src/goal-tracker/goalSchema.ts`
 * - Storage rules and invariants: `docs/SCHEMA_REFERENCE.md` and `docs/EDGE_CASES.md`
 */
import { Command } from 'commander';
import path from 'node:path';
import process from 'node:process';
import { GoalDraftSchema } from '../goal-tracker/goalSchema.js';
import { GoalStore } from '../goal-tracker/goalStore.js';
import { readYamlDocumentFile, stringifyYaml } from '../shared/yamlFile.js';

export function createGoalCommands(): Command {
  const cmd = new Command('goal').description('Manage the goals registry');

  cmd
    .command('list')
    .description('List goals')
    .option(
      '--file <path>',
      'Goals registry path (default: agent-cognition-research/registries/goals_registry.md)'
    )
    .option('--json', 'Output as JSON')
    .action(async (options: { file?: string; json?: boolean }) => {
      const store = new GoalStore(options.file ? { registryPath: options.file } : undefined);
      const goals = await store.list();

      if (options.json) {
        process.stdout.write(`${JSON.stringify(goals, null, 2)}\n`);
        return;
      }

      for (const goal of goals) {
        process.stdout.write(
          `${goal.id}\t${goal.status}\t${goal.level}\tP${goal.priority}\t${goal.statement}\n`
        );
      }
    });

  cmd
    .command('get')
    .description('Get a goal by id')
    .argument('<id>', 'Goal id (e.g., GOAL-001)')
    .option(
      '--file <path>',
      'Goals registry path (default: agent-cognition-research/registries/goals_registry.md)'
    )
    .option('--json', 'Output as JSON')
    .action(async (id: string, options: { file?: string; json?: boolean }) => {
      const store = new GoalStore(options.file ? { registryPath: options.file } : undefined);
      const goal = await store.get(id);
      if (!goal) {
        process.stderr.write(`Not found: ${id}\n`);
        process.exitCode = 1;
        return;
      }
      if (options.json) {
        process.stdout.write(`${JSON.stringify(goal, null, 2)}\n`);
        return;
      }
      process.stdout.write(`${stringifyYaml(goal)}\n`);
    });

  cmd
    .command('validate')
    .description('Validate goals registry (schema + hierarchy checks)')
    .option(
      '--file <path>',
      'Goals registry path (default: agent-cognition-research/registries/goals_registry.md)'
    )
    .action(async (options: { file?: string }) => {
      const store = new GoalStore(options.file ? { registryPath: options.file } : undefined);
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
    .command('add')
    .description('Add a new goal from a YAML file')
    .requiredOption('--from <file>', 'Path to YAML file containing the goal')
    .option(
      '--file <path>',
      'Goals registry path (default: agent-cognition-research/registries/goals_registry.md)'
    )
    .option('--id <id>', 'Override id (otherwise auto-assign next GOAL-XXX)')
    .action(async (options: { from: string; file?: string; id?: string }) => {
      const raw = await readYamlDocumentFile(path.resolve(process.cwd(), options.from));
      const parsed = GoalDraftSchema.safeParse(raw);
      if (!parsed.success) {
        process.stderr.write(`${parsed.error}\n`);
        process.exitCode = 1;
        return;
      }
      const store = new GoalStore(options.file ? { registryPath: options.file } : undefined);
      const addOptions: { idOverride?: string } = {};
      if (options.id) addOptions.idOverride = options.id;
      const goal = await store.add(parsed.data, addOptions);
      process.stdout.write(`Added ${goal.id}\n`);
    });

  cmd
    .command('update')
    .description('Replace an existing goal from a YAML file')
    .argument('<id>', 'Goal id (e.g., GOAL-002)')
    .requiredOption('--from <file>', 'Path to YAML file containing the goal')
    .option(
      '--file <path>',
      'Goals registry path (default: agent-cognition-research/registries/goals_registry.md)'
    )
    .action(async (id: string, options: { from: string; file?: string }) => {
      const raw = await readYamlDocumentFile(path.resolve(process.cwd(), options.from));
      const parsed = GoalDraftSchema.safeParse(raw);
      if (!parsed.success) {
        process.stderr.write(`${parsed.error}\n`);
        process.exitCode = 1;
        return;
      }
      const store = new GoalStore(options.file ? { registryPath: options.file } : undefined);
      await store.update(id, parsed.data);
      process.stdout.write(`Updated ${id}\n`);
    });

  return cmd;
}
