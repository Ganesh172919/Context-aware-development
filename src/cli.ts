#!/usr/bin/env node
/**
 * ContextOS CLI entrypoint.
 *
 * This file defines the root `cad` command and composes the CLI from
 * subcommand modules under `src/cli/*Commands.ts`.
 *
 * Design goals:
 * - Keep “logic” in store/modules (not in the CLI layer).
 * - Make correctness verifiable via `cad check` (schemas + invariants + index drift).
 * - Keep the CLI surface stable enough to be called from IDE integrations.
 *
 * Production notes:
 * - This file is published as an npm `bin` entry and should remain compatible
 *   with Node >= 20.
 * - Version is read from the repository's `package.json` at runtime to avoid
 *   manual sync errors.
 *
 * Debugging:
 * - Set `CAD_DEBUG=1` to print stack traces for uncaught failures.
 *
 * References:
 * - CLI usage: `docs/CLI_REFERENCE.md`
 * - System architecture: `docs/ARCHITECTURE.md`
 */
import { Command } from 'commander';
import fs from 'node:fs/promises';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { createContextCommands } from './cli/contextCommands.js';
import { createDecisionCommands } from './cli/decisionCommands.js';
import { createGoalCommands } from './cli/goalCommands.js';
import { createInvariantCommands, runInvariantCheck } from './cli/invariantCommands.js';
import { createComponentCommands } from './cli/componentCommands.js';
import { createIterationCommands } from './cli/iterationCommands.js';
import { createMetricsCommands } from './cli/metricsCommands.js';
import { createBundleCommands } from './cli/bundleCommands.js';
import { createPerfCommands } from './cli/perfCommands.js';
import { createTaskCommands } from './cli/taskCommands.js';
import { createPlanCommands } from './cli/planCommands.js';
import { createLeasesCommands } from './cli/leasesCommands.js';
import { createInitCommands } from './cli/initCommands.js';
import { createOpsCommands } from './cli/opsCommands.js';
import { createGraphCommands } from './cli/graphCommands.js';
import { createSupportCommands } from './cli/supportCommands.js';
import { createGateCommand } from './cli/gateCommands.js';
import { createCloudCommands } from './cli/cloudCommands.js';
import { createAgentCommands } from './cli/agentCommands.js';
import { createRunCommands } from './cli/runCommands.js';
import { createUsageCommands } from './cli/usageCommands.js';
import { createBillingCommands } from './cli/billingCommands.js';
import { createPluginsCommands } from './cli/pluginsCommands.js';
import { createAdminCommands } from './cli/adminCommands.js';
import { createCostCommands } from './cli/costCommands.js';
import { createOptimizeCommands } from './cli/optimizeCommands.js';
import { createWorkflowCommands } from './cli/workflowCommands.js';
import { createLocalCommands } from './cli/localCommands.js';
import { createRunnerCommands } from './cli/runnerCommands.js';
import { createDaemonCommands } from './cli/daemonCli.js';
import { createDoctorCommands } from './cli/doctorCommands.js';
import { createDemoCommands } from './cli/demoCommands.js';
import { createIngestCommands } from './cli/ingestCommands.js';
import { createUiCommands } from './cli/uiCommands.js';
import { toCliError, writeCliError } from './cli/errorEnvelope.js';
import { resolveCachePolicy } from './runtime/cachePolicy.js';

// Keep stdout clean for command outputs (IDs, JSON, etc.) by default.
// Structured logs should go to stderr unless the caller explicitly overrides.
if (process.env.CAD_LOG_STDERR === undefined) process.env.CAD_LOG_STDERR = '1';

async function readPackageVersion(): Promise<string> {
  try {
    const raw = await fs.readFile(new URL('../package.json', import.meta.url), 'utf8');
    const json = JSON.parse(raw) as { version?: unknown };
    if (typeof json.version === 'string' && json.version.trim().length > 0)
      return json.version.trim();
  } catch {
    // Fall through.
  }
  return '0.0.0';
}

export function createProgram(options: { version: string }): Command {
  const program = new Command();

  program
    .name('cad')
    .description('Context-Aware Development CLI (ContextOS)')
    .version(options.version)
    .option(
      '--project-root <path>',
      'Project root override (default: CAD_PROJECT_ROOT env var, then .cad/project.json discovery)'
    )
    .option(
      '--cache-policy <policy>',
      'Cache policy: read-write|read-only (default: CAD_CACHE_POLICY or read-write)'
    );

  // Minimal CLI bootstrap — no server infrastructure needed for CLI commands.
  // Stores, caches, and providers are already lazy-initialized on first use.
  program.hook('preAction', () => {
    const opts = program.opts<{ cachePolicy?: string }>();
    if (opts.cachePolicy !== undefined) {
      process.env.CAD_CACHE_POLICY = resolveCachePolicy(opts.cachePolicy);
    }
  });

  program.addCommand(createContextCommands());
  program.addCommand(createGoalCommands());
  program.addCommand(createDecisionCommands());
  program.addCommand(createInvariantCommands());
  program.addCommand(createComponentCommands());
  program.addCommand(createIterationCommands());
  program.addCommand(createMetricsCommands());
  program.addCommand(createBundleCommands());
  program.addCommand(createPerfCommands());
  program.addCommand(createGraphCommands());
  program.addCommand(createPlanCommands());
  program.addCommand(createTaskCommands());
  program.addCommand(createLeasesCommands());
  program.addCommand(createInitCommands());
  program.addCommand(createOpsCommands());
  program.addCommand(createSupportCommands());
  program.addCommand(createGateCommand());
  program.addCommand(createCloudCommands());
  program.addCommand(createAgentCommands());
  program.addCommand(createRunCommands());
  program.addCommand(createUsageCommands());
  program.addCommand(createBillingCommands());
  program.addCommand(createPluginsCommands());
  program.addCommand(createAdminCommands());
  program.addCommand(createCostCommands());
  program.addCommand(createOptimizeCommands());
  program.addCommand(createWorkflowCommands());
  program.addCommand(createLocalCommands());
  program.addCommand(createRunnerCommands());
  program.addCommand(createDaemonCommands());
  program.addCommand(createDoctorCommands());
  program.addCommand(createDemoCommands());
  program.addCommand(createIngestCommands());
  program.addCommand(createUiCommands());

  program
    .command('check')
    .description('Shortcut for `cad inv check`')
    .option('--json', 'Output as JSON')
    .action(async (options: { json?: boolean }) => {
      await runInvariantCheck(options);
    });

  return program;
}

export async function runCli(argv: string[]): Promise<void> {
  const previousArgv = process.argv;
  process.argv = argv.slice();
  const version = await readPackageVersion();
  const program = createProgram({ version });
  try {
    await program.parseAsync(argv);
  } finally {
    process.argv = previousArgv;
  }
}

const isDirectRun =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  runCli(process.argv).catch((err) => {
    const cliError = toCliError(err);
    writeCliError(cliError, { includeStack: Boolean(process.env.CAD_DEBUG) });
    process.exitCode = process.exitCode && process.exitCode !== 0 ? process.exitCode : 1;
  });
}
