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
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { ContextStore } from '../context-engine/contextStore.js';
import { runGoalDoctor } from '../goal-tracker/goalDoctor.js';
import { GoalDraftSchema } from '../goal-tracker/goalSchema.js';
import { GoalStore } from '../goal-tracker/goalStore.js';
import { readYamlDocumentFile, stringifyYaml } from '../shared/yamlFile.js';
import {
  resolveProjectLayout,
  resolvePathFromProjectRoot
} from '../runtime/projectLayout.js';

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
      const layout = await resolveProjectLayout();
      const registryPath = options.file
        ? resolvePathFromProjectRoot(layout.projectRoot, options.file)
        : path.join(layout.registriesRoot, 'goals_registry.md');
      const store = new GoalStore({ registryPath });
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
      const layout = await resolveProjectLayout();
      const registryPath = options.file
        ? resolvePathFromProjectRoot(layout.projectRoot, options.file)
        : path.join(layout.registriesRoot, 'goals_registry.md');
      const store = new GoalStore({ registryPath });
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
      const layout = await resolveProjectLayout();
      const registryPath = options.file
        ? resolvePathFromProjectRoot(layout.projectRoot, options.file)
        : path.join(layout.registriesRoot, 'goals_registry.md');
      const store = new GoalStore({ registryPath });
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
    .command('doctor')
    .description('Report goal↔context drift signals (missing links, broken links, overdue reviews)')
    .option('--goal-file <path>', 'Goals registry path')
    .option('--file <path>', 'Alias for --goal-file')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--include-deprecated-context', 'Include deprecated context units when validating links')
    .option('--format <fmt>', 'Output format: text|json', 'text')
    .option('--out <file>', 'Write report output to file')
    .option('--json', 'Output as JSON')
    .action(
      async (options: {
        goalFile?: string;
        file?: string;
        root?: string;
        includeDeprecatedContext?: boolean;
        format?: string;
        out?: string;
        json?: boolean;
      }) => {
        const layout = await resolveProjectLayout();
        const goalFile = options.goalFile ?? options.file;
        const registryPath = goalFile
          ? resolvePathFromProjectRoot(layout.projectRoot, goalFile)
          : path.join(layout.registriesRoot, 'goals_registry.md');
        const storeRoot = options.root
          ? resolvePathFromProjectRoot(layout.projectRoot, options.root)
          : layout.contextRoot;

        const goals = await new GoalStore({ registryPath }).list();
        const contextUnits = await new ContextStore({ rootDir: storeRoot }).list();
        const report = runGoalDoctor({
          goals,
          context_units: contextUnits,
          includeDeprecatedContext: options.includeDeprecatedContext ?? false
        });

        const requestedFormat = options.json
          ? 'json'
          : (options.format ?? 'text').trim().toLowerCase();
        if (requestedFormat !== 'text' && requestedFormat !== 'json') {
          throw new Error(`Invalid --format ${options.format}; expected text|json`);
        }

        let rendered = '';
        if (requestedFormat === 'json') {
          rendered = `${JSON.stringify(report, null, 2)}\n`;
        } else {
          const lines: string[] = [];
          lines.push('Goal doctor report');
          lines.push(`Generated at: ${report.generated_at}`);
          lines.push(`Active goals: ${report.summary.active_goals_total}`);
          lines.push(
            `Missing related_context: ${report.summary.active_missing_related_context}`
          );
          lines.push(
            `Broken related_context links: ${report.summary.active_broken_related_context_links}`
          );
          lines.push(
            `Overdue linked context: ${report.summary.active_linked_context_overdue}`
          );
          if (report.findings.length > 0) {
            lines.push('Findings:');
            for (const finding of report.findings) {
              lines.push(
                `- ${finding.severity.toUpperCase()} ${finding.goal_id}${
                  finding.context_id ? ` ${finding.context_id}` : ''
                } ${finding.category}: ${finding.message}`
              );
            }
          }
          rendered = `${lines.join('\n')}\n`;
        }

        if (options.out) {
          const outPath = resolvePathFromProjectRoot(layout.projectRoot, options.out);
          await fs.mkdir(path.dirname(outPath), { recursive: true });
          await fs.writeFile(outPath, rendered, 'utf8');
          process.stdout.write(`Wrote ${path.relative(layout.projectRoot, outPath)}\n`);
          if (!options.json && requestedFormat === 'text') {
            return;
          }
        }

        process.stdout.write(rendered);
      }
    );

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
      const layout = await resolveProjectLayout();
      const registryPath = options.file
        ? resolvePathFromProjectRoot(layout.projectRoot, options.file)
        : path.join(layout.registriesRoot, 'goals_registry.md');
      const store = new GoalStore({ registryPath });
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
      const layout = await resolveProjectLayout();
      const registryPath = options.file
        ? resolvePathFromProjectRoot(layout.projectRoot, options.file)
        : path.join(layout.registriesRoot, 'goals_registry.md');
      const store = new GoalStore({ registryPath });
      await store.update(id, parsed.data);
      process.stdout.write(`Updated ${id}\n`);
    });

  return cmd;
}
