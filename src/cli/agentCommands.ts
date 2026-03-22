import { Command } from 'commander';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline/promises';
import { resolveCloudClient, writeJson } from './cloudV2Common.js';
import { resolveProjectLayout } from '../runtime/projectLayout.js';
import { runAgentEvalSuite } from '../agent/eval/agentEval.js';
import { listLocalRuns, readRunSummary, runLocalAgent } from '../agent/localAgent.js';
import { CadAgent } from '../agent/agentFacade.js';
import {
  appendRunEvent,
  LOCAL_RUN_ARTIFACT_KINDS,
  refreshLocalRunStates,
  refreshRunLifecycle,
  runDir,
  requestRunCancel
} from '../agent/runStore.js';
import { applyPatchToGitRoot } from '../shared/gitApplyPatch.js';
import { execShell } from '../local/exec.js';
import { createGitWorktree, removeGitWorktree } from '../shared/gitWorktree.js';
import { ContextProvider } from '../cad-sdk/contextProvider.js';
import { resolveCostProfile } from '../runtime/costPolicy.js';
import { color, renderBar, renderKeyValueRows, severityTone, toneByBudgetStatus } from './tty.js';

type ValidationProfile = 'fast' | 'standard' | 'strict';

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function readPackageScripts(projectRoot: string): Promise<Record<string, string>> {
  try {
    const raw = await fs.readFile(path.join(projectRoot, 'package.json'), 'utf8');
    const parsed = JSON.parse(raw) as { scripts?: Record<string, string> };
    return parsed.scripts ?? {};
  } catch {
    return {};
  }
}

async function defaultValidationCommands(
  projectRoot: string,
  profile: ValidationProfile
): Promise<string[]> {
  const commands: string[] = [];
  const hasPackageJson = await fileExists(path.join(projectRoot, 'package.json'));
  const hasDistCli = await fileExists(path.join(projectRoot, 'dist', 'cli.js'));
  const scripts = hasPackageJson ? await readPackageScripts(projectRoot) : {};

  if (profile === 'fast') {
    if (hasDistCli) commands.push('node dist/cli.js check');
    else if (typeof scripts.test === 'string') commands.push('npm test');
  } else if (profile === 'strict') {
    if (typeof scripts['local:verify'] === 'string') commands.push('npm run local:verify');
    else {
      if (typeof scripts.build === 'string') commands.push('npm run build');
      if (hasDistCli) {
        commands.push('node dist/cli.js check');
        commands.push('node dist/cli.js inv check');
      }
      if (typeof scripts.test === 'string') commands.push('npm test');
    }
  } else {
    if (hasDistCli) commands.push('node dist/cli.js check');
    if (typeof scripts.test === 'string') commands.push('npm test');
    if (hasDistCli) commands.push('node dist/cli.js inv check');
  }

  return commands.length > 0 ? commands : ['npm test'];
}

function parseValidationProfile(value: string | undefined): ValidationProfile {
  const normalized = value?.trim().toLowerCase() ?? 'fast';
  if (normalized === 'fast' || normalized === 'standard' || normalized === 'strict') {
    return normalized;
  }
  throw new Error('Invalid --validation-profile, expected fast|standard|strict');
}

async function tryLinkNodeModules(repoRoot: string, workspaceRoot: string): Promise<void> {
  if (repoRoot === workspaceRoot) return;
  const src = path.join(repoRoot, 'node_modules');
  const dest = path.join(workspaceRoot, 'node_modules');
  try {
    const stat = await fs.stat(src);
    if (!stat.isDirectory()) return;
  } catch {
    return;
  }
  try {
    await fs.lstat(dest);
    return;
  } catch {
    // continue
  }
  const type = process.platform === 'win32' ? 'junction' : 'dir';
  await fs.symlink(src, dest, type).catch(() => undefined);
}

async function confirmPrompt(prompt: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (await rl.question(prompt)).trim().toLowerCase();
    return answer === 'y' || answer === 'yes';
  } finally {
    rl.close();
  }
}

function parsePositiveIntOption(value: number | undefined, label: string): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`Invalid ${label}; expected a positive integer`);
  }
  return Math.floor(value);
}

function parsePositiveNumberOption(value: number | undefined, label: string): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`Invalid ${label}; expected a positive number`);
  }
  return value;
}

async function applyLocalRunPatch(options: {
  projectRoot: string;
  runId: string;
  yes: boolean;
  validate: boolean;
}): Promise<{ ok: boolean; error?: string }> {
  const summary = await readRunSummary(options.projectRoot, options.runId);
  const dir = runDir(options.projectRoot, options.runId);
  const patchPath = path.join(dir, 'patch.diff');

  let patchDiff = '';
  try {
    patchDiff = await fs.readFile(patchPath, 'utf8');
  } catch {
    return { ok: false, error: `Missing patch artifact: ${patchPath}` };
  }

  if (patchDiff.trim().length === 0) {
    return { ok: false, error: 'Patch is empty; nothing to apply.' };
  }

  const filesChanged = summary?.changes?.files ?? null;
  if (!options.yes) {
    const confirmed = await confirmPrompt(
      `Apply run ${options.runId} patch to project root${
        filesChanged !== null ? ` (files=${filesChanged})` : ''
      }? [y/N] `
    );
    if (!confirmed) {
      return { ok: false, error: 'Canceled' };
    }
  }

  const applied = await applyPatchToGitRoot({
    projectRoot: options.projectRoot,
    patchDiff,
    patchDir: path.join(options.projectRoot, '.cad', 'agent', 'patches'),
    patchNamePrefix: `agent-${options.runId.slice(0, 12)}`,
    requireClean: true
  });
  if (!applied.ok) {
    await appendRunEvent(options.projectRoot, options.runId, {
      type: 'apply_to_root',
      ok: false,
      error: applied.error
    }).catch(() => undefined);
    return { ok: false, error: applied.error };
  }

  await appendRunEvent(options.projectRoot, options.runId, {
    type: 'apply_to_root',
    ok: true,
    patch_path: path.relative(options.projectRoot, applied.patchPath).replaceAll('\\', '/')
  }).catch(() => undefined);

  if (!options.validate) return { ok: true };

  const commands =
    summary?.validation?.commands && summary.validation.commands.length > 0
      ? summary.validation.commands
      : await defaultValidationCommands(options.projectRoot, 'standard');

  for (const command of commands) {
    const res = await execShell(command, {
      cwd: options.projectRoot,
      timeoutMs: 30 * 60 * 1000
    });
    await appendRunEvent(options.projectRoot, options.runId, {
      type: 'apply_validation_command',
      command,
      ok: res.ok,
      exit_code: res.exitCode,
      elapsed_ms: res.elapsedMs
    }).catch(() => undefined);
    if (!res.ok) {
      return { ok: false, error: `Validation failed: ${command}` };
    }
  }

  return { ok: true };
}

export function createAgentCommands(): Command {
  const cmd = new Command('agent').description('Agent run workflows (local-first, Cloud optional)');

  cmd
    .command('list')
    .description('List autonomous agent runs')
    .option('--project <id>', 'Filter by project id (defaults to linked Cloud project)')
    .option('--status <status>', 'Filter status: queued|running|completed|failed|canceled')
    .option('--limit <n>', 'Maximum runs to return', (value) => Number(value), 25)
    .option('--json', 'Output as JSON')
    .action(
      async (options: { project?: string; status?: string; limit: number; json?: boolean }) => {
        const { client, projectId } = await resolveCloudClient();
        const params: {
          projectId?: string;
          status?: 'queued' | 'running' | 'completed' | 'failed' | 'canceled';
          limit?: number;
        } = { limit: options.limit };

        const project = options.project?.trim() || projectId || null;
        if (project) params.projectId = project;

        const status = options.status?.trim() || null;
        if (status)
          params.status = status as 'queued' | 'running' | 'completed' | 'failed' | 'canceled';

        const runs = await client.listAgentRuns(params);
        if (options.json) {
          writeJson({ runs });
          return;
        }
        for (const run of runs) {
          process.stdout.write(
            `${run.id}\t${run.status}\t${run.project_id}\t${run.model_provider}:${run.model_name}\t${run.created_at}\n`
          );
        }
      }
    );

  cmd
    .command('run')
    .description('Unified autonomous agent run (auto-selects local or cloud execution)')
    .requiredOption('--requirement <text>', 'High-level requirement')
    .option('--mode <mode>', 'Workspace mode: staged|inplace', 'staged')
    .option('--use-advanced', '[experimental] Use the complex autonomous multi-step agent', false)
    .option('--apply', 'Apply patch.diff to the project root', false)
    .option('--provider <name>', 'LLM provider: openai|anthropic|gemini|ollama|mock')
    .option('--model <name>', 'Model name override')
    .option('--model-preference <pref>', 'Model routing preference: balanced|quality|cost')
    .option('--json', 'Output as JSON')
    .action(
      async (options: {
        requirement: string;
        mode?: string;
        useAdvanced?: boolean;
        apply?: boolean;
        provider?: string;
        model?: string;
        modelPreference?: string;
        json?: boolean;
      }) => {
        const layout = await resolveProjectLayout();
        const mode = (options.mode ?? 'staged').trim().toLowerCase() as 'staged' | 'inplace';

        const result = await CadAgent.run({
          projectRoot: layout.projectRoot,
          requirement: options.requirement.trim(),
          ...(options.useAdvanced !== undefined ? { useAdvancedAgent: options.useAdvanced } : {}),
          mode,
          ...(options.provider !== undefined ? { provider: options.provider } : {}),
          ...(options.model !== undefined ? { model: options.model } : {}),
          ...(options.modelPreference !== undefined
            ? { modelPreference: options.modelPreference as any }
            : {}),
          validate: true
        });

        if (options.json) {
          writeJson(result);
          if (!result.ok) process.exitCode = 1;
          return;
        }

        process.stdout.write(
          `run_id: ${result.runId}\nstatus: ${result.ok ? 'completed' : 'failed'}\nartifacts: ${result.artifactsDir}\n`
        );
        if (!result.ok) {
          process.exitCode = 1;
        }
      }
    );

  cmd
    .command('get')
    .description('Get agent run details')
    .requiredOption('--id <runId>', 'Agent run id')
    .option('--json', 'Output as JSON')
    .action(async (options: { id: string; json?: boolean }) => {
      const { client } = await resolveCloudClient();
      const details = await client.getAgentRun(options.id.trim());
      if (options.json) {
        writeJson(details);
        return;
      }
      process.stdout.write(
        `run=${details.run.id} status=${details.run.status} project=${details.run.project_id} tasks=${details.tasks.length}\n`
      );
      for (const task of details.tasks) {
        process.stdout.write(
          `  [${String(task.task_order).padStart(2, '0')}] ${task.phase} ${task.status} ${task.title}\n`
        );
      }
    });

  const local = cmd
    .command('local')
    .description('Local autonomous runs (writes artifacts to .cad/runs)');

  local
    .command('profile')
    .description('Forecast token usage, cost, and optimization guidance before running')
    .requiredOption('--requirement <text>', 'High-level requirement')
    .option('--validation-profile <profile>', 'Validation profile: fast|standard|strict', 'fast')
    .option('--provider <name>', 'LLM provider: openai|anthropic|gemini|ollama|mock')
    .option('--model <name>', 'Model name override')
    .option('--model-preference <pref>', 'Model routing preference: balanced|quality|cost')
    .option('--budget-tokens <n>', 'Hard token budget', (value) => Number(value))
    .option('--budget-usd <n>', 'Hard USD budget', (value) => Number(value))
    .option('--max-context-units <n>', 'Cap context package size', (value) => Number(value))
    .option('--cost-profile <name>', 'Apply a named cost policy profile (safe|balanced|lean)')
    .option('--json', 'Output as JSON')
    .action(
      async (options: {
        requirement: string;
        provider?: string;
        model?: string;
        modelPreference?: string;
        validationProfile?: string;
        budgetTokens?: number;
        budgetUsd?: number;
        maxContextUnits?: number;
        costProfile?: string;
        json?: boolean;
      }) => {
        const layout = await resolveProjectLayout();
        const providerRaw = options.provider ? options.provider.trim() : null;
        if (
          providerRaw &&
          !['openai', 'anthropic', 'gemini', 'ollama', 'mock'].includes(providerRaw)
        ) {
          throw new Error('Invalid --provider, expected openai|anthropic|gemini|ollama|mock');
        }
        const provider = new ContextProvider({ projectRoot: layout.projectRoot });
        const budgetTokens = parsePositiveIntOption(options.budgetTokens, '--budget-tokens');
        const budgetUsd = parsePositiveNumberOption(options.budgetUsd, '--budget-usd');
        const maxContextUnits = parsePositiveIntOption(
          options.maxContextUnits,
          '--max-context-units'
        );
        const validationProfile = parseValidationProfile(options.validationProfile);
        const resolvedCostProfile = options.costProfile
          ? await resolveCostProfile(layout.projectRoot, options.costProfile)
          : null;
        if (options.costProfile && !resolvedCostProfile) {
          throw new Error(`Unknown --cost-profile ${options.costProfile}`);
        }
        const profile = await provider.profileLocalRun({
          task: options.requirement.trim(),
          ...(providerRaw
            ? { provider: providerRaw as 'openai' | 'anthropic' | 'gemini' | 'ollama' | 'mock' }
            : {}),
          ...(options.model ? { model: options.model.trim() } : {}),
          ...(options.modelPreference
            ? {
                modelPreference: options.modelPreference as 'balanced' | 'quality' | 'cost'
              }
            : {}),
          ...(budgetTokens !== undefined ? { budgetTokens } : {}),
          ...(budgetUsd !== undefined ? { budgetUsd } : {}),
          ...(maxContextUnits !== undefined ? { maxUnits: maxContextUnits } : {}),
          ...(options.costProfile ? { costProfile: options.costProfile } : {}),
          validation: await defaultValidationCommands(layout.projectRoot, validationProfile)
        });

        if (options.json) {
          writeJson(profile);
          return;
        }

        process.stdout.write(`${color('Local Run Profile', 'bold')}\n`);
        process.stdout.write(
          `${renderKeyValueRows([
            ['cost_profile', resolvedCostProfile?.name ?? '(direct flags/defaults)'],
            ['validation_profile', validationProfile],
            ['model', `${profile.llm.provider ?? 'auto'}:${profile.llm.model}`],
            ['strategy', profile.retrieval.strategy],
            ['selected_units', String(profile.retrieval.selected_units)],
            ['skipped_units', String(profile.retrieval.skipped_units)],
            ['estimated_tokens', String(profile.prompt.token_usage.estimated_total_tokens)],
            ['estimated_cost_usd', String(profile.cost.estimated?.total_usd ?? 0)],
            [
              'risk',
              color(
                profile.optimization.risk_level.toUpperCase(),
                severityTone(profile.optimization.risk_level)
              )
            ],
            ['recommended_profile', profile.optimization.recommended_profile]
          ])}\n`
        );
        process.stdout.write(
          `budget ${renderBar({
            value:
              profile.prompt.token_usage.actual_total_tokens ??
              profile.prompt.token_usage.estimated_total_tokens,
            total: profile.retrieval.tokens_budget,
            width: 26
          })} ${color(profile.cost.budget_status, toneByBudgetStatus(profile.cost.budget_status))}\n`
        );
        if ((profile.retrieval.supplemental_source_ids?.length ?? 0) > 0) {
          process.stdout.write(
            `supplemental_sources: ${profile.retrieval.supplemental_source_ids?.join(', ')}\n`
          );
        }
        if (profile.optimization.recommendations.length > 0) {
          process.stdout.write('recommendations:\n');
          for (const recommendation of profile.optimization.recommendations) {
            process.stdout.write(
              `- ${recommendation.title} (impact=${recommendation.impact}, token_savings=${recommendation.estimated_token_savings}, cost_savings_usd=${recommendation.estimated_cost_savings_usd})\n`
            );
          }
        }
        if (profile.optimization.provider_cache_hint) {
          process.stdout.write(`cache_hint: ${profile.optimization.provider_cache_hint.summary}\n`);
        }
      }
    );

  local
    .command('run')
    .description('Execute a local agent run against the current repository')
    .requiredOption('--requirement <text>', 'High-level requirement')
    .option('--mode <mode>', 'Workspace mode: staged|inplace', 'staged')
    .option('--validation-profile <profile>', 'Validation profile: fast|standard|strict', 'fast')
    .option('--apply', 'Apply patch.diff to the project root (requires clean git status)', false)
    .option('--yes', 'Skip apply confirmation prompt (only meaningful with --apply)', false)
    .option('--keep-worktree', 'Keep staged git worktree for debugging', false)
    .option('--no-validate', 'Skip validation commands in the workspace')
    .option(
      '--validation <cmd...>',
      'Validation commands override (replaces defaults). Example: --validation \"npm test\"',
      []
    )
    .option('--budget-tokens <n>', 'Hard token budget', (value) => Number(value))
    .option('--budget-usd <n>', 'Hard USD budget', (value) => Number(value))
    .option('--max-context-units <n>', 'Cap context package size', (value) => Number(value))
    .option('--cost-profile <name>', 'Apply a named cost policy profile (safe|balanced|lean)')
    .option('--timeout-seconds <n>', 'Stop the run if it exceeds the timeout', (value) =>
      Number(value)
    )
    .option('--emit-trace', 'Include the run trace in JSON output', false)
    .option('--no-analytics', 'Disable local task session/productivity telemetry')
    .option('--provider <name>', 'LLM provider: openai|anthropic|gemini|ollama|mock')
    .option('--model <name>', 'Model name override')
    .option('--model-preference <pref>', 'Model routing preference: balanced|quality|cost')
    .option('--json', 'Output as JSON')
    .action(
      async (options: {
        requirement: string;
        mode?: string;
        apply?: boolean;
        yes?: boolean;
        keepWorktree?: boolean;
        validate?: boolean;
        validationProfile?: string;
        validation: string[];
        budgetTokens?: number;
        budgetUsd?: number;
        maxContextUnits?: number;
        costProfile?: string;
        timeoutSeconds?: number;
        emitTrace?: boolean;
        analytics?: boolean;
        provider?: string;
        model?: string;
        modelPreference?: string;
        json?: boolean;
      }) => {
        const layout = await resolveProjectLayout();
        const providerRaw = options.provider ? options.provider.trim() : null;
        if (
          providerRaw &&
          !['openai', 'anthropic', 'gemini', 'ollama', 'mock'].includes(providerRaw)
        ) {
          throw new Error('Invalid --provider, expected openai|anthropic|gemini|ollama|mock');
        }
        const mode = (options.mode ?? 'staged').trim().toLowerCase();
        if (!['staged', 'inplace'].includes(mode)) {
          throw new Error('Invalid --mode, expected staged|inplace');
        }

        const apply = options.apply ?? false;
        const yes = options.yes ?? false;
        const keepWorktree = options.keepWorktree ?? false;
        const validate = options.validate ?? true;
        const validationProfile = parseValidationProfile(options.validationProfile);
        const budgetTokens = parsePositiveIntOption(options.budgetTokens, '--budget-tokens');
        const budgetUsd = parsePositiveNumberOption(options.budgetUsd, '--budget-usd');
        const maxContextUnits = parsePositiveIntOption(
          options.maxContextUnits,
          '--max-context-units'
        );
        const timeoutSeconds = parsePositiveIntOption(options.timeoutSeconds, '--timeout-seconds');
        if (options.costProfile) {
          const profile = await resolveCostProfile(layout.projectRoot, options.costProfile);
          if (!profile) throw new Error(`Unknown --cost-profile ${options.costProfile}`);
        }
        const emitTrace = options.emitTrace ?? false;
        const analytics = options.analytics ?? true;

        if (mode === 'inplace' && !apply) {
          throw new Error(
            'Refusing to run in --mode inplace without --apply (would mutate project root). Use the default staged mode for review-first execution.'
          );
        }

        if (apply) {
          const status = await execShell('git status --porcelain', {
            cwd: layout.projectRoot,
            timeoutMs: 20_000
          });
          if (status.ok && status.stdout.trim().length > 0) {
            throw new Error(
              'Project has uncommitted changes. Commit or stash them (or clean the working tree) before using --apply.'
            );
          }
        }

        const result = await runLocalAgent({
          projectRoot: layout.projectRoot,
          requirement: options.requirement.trim(),
          mode: mode as 'staged' | 'inplace',
          keepWorktree,
          validate,
          validationProfile,
          analytics,
          ...(timeoutSeconds !== undefined ? { timeoutSeconds } : {}),
          ...(options.validation.length > 0 ? { validation: options.validation } : {}),
          ...(budgetTokens !== undefined ? { budgetTokens } : {}),
          ...(budgetUsd !== undefined ? { budgetUsd } : {}),
          ...(maxContextUnits !== undefined ? { maxContextUnits } : {}),
          ...(options.costProfile ? { costProfile: options.costProfile } : {}),
          ...(providerRaw
            ? { provider: providerRaw as 'openai' | 'anthropic' | 'gemini' | 'ollama' | 'mock' }
            : {}),
          ...(options.model ? { model: options.model.trim() } : {}),
          ...(options.modelPreference
            ? {
                modelPreference: options.modelPreference as 'balanced' | 'quality' | 'cost'
              }
            : {})
        });

        const payload = {
          ok: result.ok,
          run_id: result.runId,
          run_dir: result.runDir,
          summary: result.summary,
          ...(emitTrace && result.trace ? { trace: result.trace } : {})
        };

        if (apply && result.ok) {
          const applied = await applyLocalRunPatch({
            projectRoot: layout.projectRoot,
            runId: result.runId,
            yes,
            validate
          });
          if (!applied.ok) {
            payload.ok = false;
            payload.summary = { ...payload.summary, status: 'failed', error: applied.error } as any;
          }
        }

        if (options.json) {
          writeJson(payload);
          if (!payload.ok) process.exitCode = 1;
          return;
        }

        process.stdout.write(
          `run_id: ${payload.run_id}\nstatus: ${payload.summary.status}\nartifacts: ${payload.run_dir}\n`
        );
        if (!payload.ok) {
          process.stderr.write(`${payload.summary.error ?? 'Local run failed.'}\n`);
          process.exitCode = 1;
        }
      }
    );

  local
    .command('list')
    .description('List local agent runs')
    .option('--limit <n>', 'Maximum runs', (value) => Number(value), 25)
    .option('--json', 'Output as JSON')
    .action(async (options: { limit: number; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      await refreshLocalRunStates(layout.projectRoot);
      const runs = (await listLocalRuns(layout.projectRoot)).slice(0, Math.max(1, options.limit));
      if (options.json) {
        writeJson({ runs });
        return;
      }
      for (const run of runs) {
        const excerpt =
          run.requirement.length > 80 ? `${run.requirement.slice(0, 77)}...` : run.requirement;
        process.stdout.write(`${run.id}\t${run.status}\t${run.created_at}\t${excerpt}\n`);
      }
    });

  local
    .command('get')
    .description('Get a local run summary')
    .requiredOption('--id <runId>', 'Local run id')
    .option('--json', 'Output as JSON')
    .action(async (options: { id: string; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const runId = options.id.trim();
      await refreshRunLifecycle(layout.projectRoot, runId);
      const summary = await readRunSummary(layout.projectRoot, runId);
      if (!summary) {
        throw new Error(`Run not found: ${runId}`);
      }
      if (options.json) {
        writeJson({ run: summary });
        return;
      }
      process.stdout.write(
        `id: ${summary.id}\nstatus: ${summary.status}\ncreated_at: ${summary.created_at}\nrequirement: ${summary.requirement}\n`
      );
    });

  local
    .command('status')
    .description('Refresh lifecycle state and show one run or the recent queue')
    .option('--id <runId>', 'Local run id')
    .option('--limit <n>', 'Maximum runs when --id is omitted', (value) => Number(value), 10)
    .option('--json', 'Output as JSON')
    .action(async (options: { id?: string; limit: number; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      if (options.id) {
        const runId = options.id.trim();
        const refreshed = await refreshRunLifecycle(layout.projectRoot, runId);
        if (!refreshed) throw new Error(`Run not found: ${runId}`);
        if (options.json) {
          writeJson({ run: refreshed });
          return;
        }
        process.stdout.write(
          `id: ${refreshed.id}\nstatus: ${refreshed.status}\nupdated_at: ${refreshed.updated_at}\nvalidation_profile: ${refreshed.execution?.validation_profile ?? 'n/a'}\ntimeout_seconds: ${refreshed.execution?.timeout_seconds ?? 'n/a'}\n`
        );
        return;
      }

      await refreshLocalRunStates(layout.projectRoot);
      const runs = (await listLocalRuns(layout.projectRoot)).slice(0, Math.max(1, options.limit));
      if (options.json) {
        writeJson({ runs });
        return;
      }
      for (const run of runs) {
        process.stdout.write(
          `${run.id}\t${run.status}\t${run.execution?.validation_profile ?? 'n/a'}\t${run.updated_at}\t${run.requirement}\n`
        );
      }
    });

  local
    .command('cancel')
    .description('Cancel a local run by writing a cancel token (best-effort)')
    .requiredOption('--id <runId>', 'Local run id')
    .option('--json', 'Output as JSON')
    .action(async (options: { id: string; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const runId = options.id.trim();
      const updated = await requestRunCancel(layout.projectRoot, runId);
      const payload = { ok: true, run_id: runId, ...(updated ? { run: updated } : {}) };
      if (options.json) {
        writeJson(payload);
        return;
      }
      process.stdout.write(`Canceled ${runId}\n`);
    });

  local
    .command('retry')
    .description('Create a fresh run using the prior run configuration')
    .requiredOption('--id <runId>', 'Local run id to retry')
    .option('--json', 'Output as JSON')
    .action(async (options: { id: string; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const prior = await readRunSummary(layout.projectRoot, options.id.trim());
      if (!prior) throw new Error(`Run not found: ${options.id.trim()}`);

      const provider = prior.llm?.provider;
      const model = prior.llm?.model;
      const retried = await runLocalAgent({
        projectRoot: layout.projectRoot,
        requirement: prior.requirement,
        retryOfRunId: prior.id,
        mode: prior.execution?.mode ?? 'staged',
        validationProfile: prior.execution?.validation_profile ?? 'fast',
        ...(prior.execution?.timeout_seconds
          ? { timeoutSeconds: prior.execution.timeout_seconds }
          : {}),
        ...(prior.execution?.cost_profile ? { costProfile: prior.execution.cost_profile } : {}),
        ...(provider
          ? { provider: provider as 'openai' | 'anthropic' | 'gemini' | 'ollama' | 'mock' }
          : {}),
        ...(model ? { model } : {})
      });
      const payload = {
        ok: retried.ok,
        run_id: retried.runId,
        run_dir: retried.runDir,
        summary: retried.summary,
        retried_from: prior.id
      };
      if (options.json) {
        writeJson(payload);
        if (!payload.ok) process.exitCode = 1;
        return;
      }
      process.stdout.write(
        `run_id: ${payload.run_id}\nstatus: ${payload.summary.status}\nretried_from: ${payload.retried_from}\n`
      );
      if (!payload.ok) process.exitCode = 1;
    });

  local
    .command('artifact')
    .description('Read a local run artifact from .cad/runs/<runId>')
    .requiredOption('--id <runId>', 'Local run id')
    .requiredOption('--kind <kind>', `Artifact kind: ${LOCAL_RUN_ARTIFACT_KINDS.join('|')}`)
    .option('--out <path>', 'Write artifact to a file instead of stdout')
    .option('--json', 'Output as JSON')
    .action(async (options: { id: string; kind: string; out?: string; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const runId = options.id.trim();
      const kind = options.kind.trim();
      if (!LOCAL_RUN_ARTIFACT_KINDS.includes(kind as (typeof LOCAL_RUN_ARTIFACT_KINDS)[number])) {
        throw new Error(`Invalid --kind, expected ${LOCAL_RUN_ARTIFACT_KINDS.join('|')}`);
      }
      const artifactPath = path.join(runDir(layout.projectRoot, runId), kind);
      const content = await fs.readFile(artifactPath, 'utf8');

      if (options.out) {
        const outPath = path.resolve(layout.projectRoot, options.out);
        await fs.mkdir(path.dirname(outPath), { recursive: true });
        await fs.writeFile(outPath, content, 'utf8');
        const payload = { ok: true, run_id: runId, kind, out: outPath };
        if (options.json) {
          writeJson(payload);
          return;
        }
        process.stdout.write(`${outPath}\n`);
        return;
      }

      if (options.json) {
        writeJson({ ok: true, run_id: runId, kind, content });
        return;
      }

      process.stdout.write(content);
    });

  local
    .command('diff')
    .description('Print patch.diff for a local run')
    .requiredOption('--id <runId>', 'Local run id')
    .option('--json', 'Output as JSON')
    .action(async (options: { id: string; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const runId = options.id.trim();
      const artifactPath = path.join(runDir(layout.projectRoot, runId), 'patch.diff');
      const patchDiff = await fs.readFile(artifactPath, 'utf8');
      if (options.json) {
        writeJson({ ok: true, run_id: runId, patch_diff: patchDiff });
        return;
      }
      process.stdout.write(patchDiff);
    });

  local
    .command('apply')
    .description('Apply patch.diff from a local run to the project root')
    .requiredOption('--id <runId>', 'Local run id')
    .option('--yes', 'Skip apply confirmation prompt', false)
    .option('--no-validate', 'Skip validations after applying patch')
    .option('--json', 'Output as JSON')
    .action(async (options: { id: string; yes?: boolean; validate?: boolean; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const runId = options.id.trim();
      const applied = await applyLocalRunPatch({
        projectRoot: layout.projectRoot,
        runId,
        yes: options.yes ?? false,
        validate: options.validate ?? true
      });
      if (options.json) {
        writeJson({ ...applied, run_id: runId });
        if (!applied.ok) process.exitCode = 1;
        return;
      }
      if (!applied.ok) {
        process.stderr.write(`${applied.error ?? 'Failed to apply patch.'}\n`);
        process.exitCode = 1;
        return;
      }
      process.stdout.write(`Applied ${runId}\n`);
    });

  local
    .command('eval')
    .description('Run a deterministic local agent eval suite (mock provider)')
    .requiredOption('--suite <path>', 'Path to agent eval suite YAML')
    .option('--out <path>', 'Write JSON report to a file')
    .option('--json', 'Output report as JSON')
    .action(async (options: { suite: string; out?: string; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const report = await runAgentEvalSuite({
        projectRoot: layout.projectRoot,
        suitePath: options.suite.trim()
      });

      if (options.out) {
        const outPath = path.resolve(layout.projectRoot, options.out);
        await fs.mkdir(path.dirname(outPath), { recursive: true });
        await fs.writeFile(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
      }

      if (options.json) {
        writeJson(report);
        if (!report.ok) process.exitCode = 1;
        return;
      }

      process.stdout.write(
        `suite: ${report.suite_id}\nok: ${String(report.ok)}\ncases: ${report.cases.length}\n`
      );
      if (!report.ok) process.exitCode = 1;
    });

  local
    .command('replay')
    .description('Replay validations for a local run without re-calling the LLM')
    .requiredOption('--id <runId>', 'Local run id')
    .option('--keep-worktree', 'Keep replay worktree for debugging', false)
    .option('--no-validate', 'Skip validations (only apply patch in a fresh worktree)')
    .option('--json', 'Output as JSON')
    .action(
      async (options: {
        id: string;
        keepWorktree?: boolean;
        validate?: boolean;
        json?: boolean;
      }) => {
        const layout = await resolveProjectLayout();
        const runId = options.id.trim();
        const summary = await readRunSummary(layout.projectRoot, runId);
        if (!summary) {
          throw new Error(`Run not found: ${runId}`);
        }

        const artifactsDir = runDir(layout.projectRoot, runId);
        const patchPath = path.join(artifactsDir, 'patch.diff');
        const patchDiff = await fs.readFile(patchPath, 'utf8');
        if (patchDiff.trim().length === 0) {
          throw new Error('patch.diff is empty; nothing to replay.');
        }

        const keepWorktree = options.keepWorktree ?? false;
        const validate = options.validate ?? true;
        const replayId = `${runId.replace(/-/g, '').slice(0, 12)}-${Date.now().toString(36)}`;
        const workspaceRoot = path.join(layout.projectRoot, '.cad', 'agent', 'replays', replayId);
        const branch = `cad-agent-replay/${replayId}`;

        const created = await createGitWorktree({
          projectRoot: layout.projectRoot,
          workspaceRoot,
          branch
        });
        if (!created.ok) {
          throw new Error(created.error);
        }

        const commandResults: Array<{
          command: string;
          ok: boolean;
          exit_code: number;
          elapsed_ms: number;
        }> = [];

        try {
          await tryLinkNodeModules(layout.projectRoot, created.workspaceRoot);

          const applied = await applyPatchToGitRoot({
            projectRoot: created.workspaceRoot,
            patchDiff,
            patchDir: path.join(created.workspaceRoot, '.cad', 'agent', 'replay', 'patches'),
            patchNamePrefix: `replay-${runId.slice(0, 12)}`,
            requireClean: true
          });
          if (!applied.ok) {
            throw new Error(applied.error);
          }

          if (validate) {
            const commands =
              summary.validation?.commands && summary.validation.commands.length > 0
                ? summary.validation.commands
                : await defaultValidationCommands(created.workspaceRoot, 'standard');

            for (const command of commands) {
              const res = await execShell(command, {
                cwd: created.workspaceRoot,
                timeoutMs: 30 * 60 * 1000
              });
              commandResults.push({
                command,
                ok: res.ok,
                exit_code: res.exitCode,
                elapsed_ms: res.elapsedMs
              });
              if (!res.ok) break;
            }
          }
        } finally {
          if (!keepWorktree) {
            await removeGitWorktree({
              projectRoot: layout.projectRoot,
              workspaceRoot: created.workspaceRoot,
              branch: created.branch
            }).catch(() => undefined);
          }
        }

        const ok = commandResults.every((r) => r.ok);
        await appendRunEvent(layout.projectRoot, runId, {
          type: 'replay',
          ok,
          ...(keepWorktree
            ? {
                replay_workspace_root: path
                  .relative(layout.projectRoot, created.workspaceRoot)
                  .replaceAll('\\', '/')
              }
            : {})
        }).catch(() => undefined);

        const payload = {
          ok,
          run_id: runId,
          replay: {
            keep_worktree: keepWorktree,
            ...(keepWorktree
              ? {
                  workspace_root: path
                    .relative(layout.projectRoot, created.workspaceRoot)
                    .replaceAll('\\', '/')
                }
              : {})
          },
          commands: commandResults
        };

        if (options.json) {
          writeJson(payload);
          if (!ok) process.exitCode = 1;
          return;
        }

        process.stdout.write(`ok: ${String(ok)}\ncommands: ${commandResults.length}\n`);
        if (!ok) process.exitCode = 1;
      }
    );

  return cmd;
}
