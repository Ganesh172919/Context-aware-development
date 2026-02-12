/**
 * `cad decision|dec` — Decision Recorder commands.
 *
 * Decision history is stored in a machine-parsed registry:
 * - `agent-cognition-research/registries/decision_history.md`
 * - YAML list inside a code fence under the heading `## Current Decision History`
 *
 * Responsibilities:
 * - list/get/add decisions (via YAML draft files)
 * - validate decision history against schema (and cross-link rules if any)
 *
 * References:
 * - Decision schema: `src/decision-recorder/decisionSchema.ts`
 * - Storage pitfalls: `docs/EDGE_CASES.md`
 */
import { Command } from 'commander';
import path from 'node:path';
import process from 'node:process';
import { DecisionDraftSchema } from '../decision-recorder/decisionSchema.js';
import { DecisionHistoryStore } from '../decision-recorder/decisionHistoryStore.js';
import { readYamlDocumentFile, stringifyYaml } from '../shared/yamlFile.js';
import {
  resolveProjectLayout,
  resolvePathFromProjectRoot
} from '../runtime/projectLayout.js';

export function createDecisionCommands(): Command {
  const cmd = new Command('decision').alias('dec').description('Manage decision history');

  cmd
    .command('list')
    .description('List decisions')
    .option(
      '--file <path>',
      'Decision history path (default: agent-cognition-research/registries/decision_history.md)'
    )
    .option('--json', 'Output as JSON')
    .action(async (options: { file?: string; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const historyPath = options.file
        ? resolvePathFromProjectRoot(layout.projectRoot, options.file)
        : path.join(layout.registriesRoot, 'decision_history.md');
      const store = new DecisionHistoryStore({ historyPath });
      const decisions = await store.list();
      if (options.json) {
        process.stdout.write(`${JSON.stringify(decisions, null, 2)}\n`);
        return;
      }
      for (const d of decisions) {
        process.stdout.write(`${d.id}\t${d.status}\t${d.type}\t${d.title}\n`);
      }
    });

  cmd
    .command('get')
    .description('Get a decision by id')
    .argument('<id>', 'Decision id (e.g., DEC-004)')
    .option(
      '--file <path>',
      'Decision history path (default: agent-cognition-research/registries/decision_history.md)'
    )
    .option('--json', 'Output as JSON')
    .action(async (id: string, options: { file?: string; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const historyPath = options.file
        ? resolvePathFromProjectRoot(layout.projectRoot, options.file)
        : path.join(layout.registriesRoot, 'decision_history.md');
      const store = new DecisionHistoryStore({ historyPath });
      const decision = await store.get(id);
      if (!decision) {
        process.stderr.write(`Not found: ${id}\n`);
        process.exitCode = 1;
        return;
      }
      if (options.json) {
        process.stdout.write(`${JSON.stringify(decision, null, 2)}\n`);
        return;
      }
      process.stdout.write(`${stringifyYaml(decision)}\n`);
    });

  cmd
    .command('validate')
    .description('Validate decision history schema + uniqueness')
    .option(
      '--file <path>',
      'Decision history path (default: agent-cognition-research/registries/decision_history.md)'
    )
    .action(async (options: { file?: string }) => {
      const layout = await resolveProjectLayout();
      const historyPath = options.file
        ? resolvePathFromProjectRoot(layout.projectRoot, options.file)
        : path.join(layout.registriesRoot, 'decision_history.md');
      const store = new DecisionHistoryStore({ historyPath });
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
    .description('Append a decision to the decision history from a YAML file')
    .requiredOption('--from <file>', 'Path to YAML file containing the decision')
    .option(
      '--file <path>',
      'Decision history path (default: agent-cognition-research/registries/decision_history.md)'
    )
    .option('--id <id>', 'Override id (otherwise auto-assign next DEC-XXX)')
    .action(async (options: { from: string; file?: string; id?: string }) => {
      const raw = await readYamlDocumentFile(path.resolve(process.cwd(), options.from));
      const parsed = DecisionDraftSchema.safeParse(raw);
      if (!parsed.success) {
        process.stderr.write(`${parsed.error}\n`);
        process.exitCode = 1;
        return;
      }
      const layout = await resolveProjectLayout();
      const historyPath = options.file
        ? resolvePathFromProjectRoot(layout.projectRoot, options.file)
        : path.join(layout.registriesRoot, 'decision_history.md');
      const store = new DecisionHistoryStore({ historyPath });
      const addOptions: { idOverride?: string } = {};
      if (options.id) addOptions.idOverride = options.id;
      const decision = await store.add(parsed.data, addOptions);
      process.stdout.write(`Added ${decision.id}\n`);
    });

  return cmd;
}
