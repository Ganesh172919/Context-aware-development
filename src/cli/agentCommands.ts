import { Command } from 'commander';
import process from 'node:process';
import { resolveCloudClient, writeJson } from './cloudV2Common.js';
import { resolveProjectLayout } from '../runtime/projectLayout.js';
import { listLocalRuns, readRunSummary, runLocalAgent } from '../agent/localAgent.js';
import { writeRunCancelToken } from '../agent/runStore.js';

export function createAgentCommands(): Command {
  const cmd = new Command('agent').description('Autonomous agent run workflows (Cloud v2)');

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
    .description('Create a new autonomous agent run')
    .requiredOption('--requirement <text>', 'High-level requirement')
    .option('--project <id>', 'Project id (defaults to linked Cloud project)')
    .option(
      '--model-preference <pref>',
      'Model routing preference: balanced|quality|cost',
      'balanced'
    )
    .option('--json', 'Output as JSON')
    .action(
      async (options: {
        requirement: string;
        project?: string;
        modelPreference?: string;
        json?: boolean;
      }) => {
        const { client, projectId } = await resolveCloudClient({ requireProjectId: false });
        const resolvedProject = options.project?.trim() || projectId;
        if (!resolvedProject) {
          throw new Error(
            'Project id is required. Pass --project <id> or link one with `cad cloud link --project <id>`.'
          );
        }
        const created = await client.createAgentRun({
          projectId: resolvedProject,
          requirement: options.requirement.trim(),
          modelPreference: (options.modelPreference ?? 'balanced') as
            | 'balanced'
            | 'quality'
            | 'cost'
        });
        if (options.json) {
          writeJson(created);
          return;
        }
        process.stdout.write(
          `Created run ${created.run.id} (${created.run.status}) for project ${created.run.project_id}\n`
        );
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
    .command('run')
    .description('Execute a local agent run against the current repository')
    .requiredOption('--requirement <text>', 'High-level requirement')
    .option('--provider <name>', 'LLM provider: openai|anthropic|ollama|mock')
    .option('--model <name>', 'Model name override')
    .option(
      '--model-preference <pref>',
      'Model routing preference: balanced|quality|cost',
      'balanced'
    )
    .option('--json', 'Output as JSON')
    .action(
      async (options: {
        requirement: string;
        provider?: string;
        model?: string;
        modelPreference?: string;
        json?: boolean;
      }) => {
        const layout = await resolveProjectLayout();
        const providerRaw = options.provider ? options.provider.trim() : null;
        if (providerRaw && !['openai', 'anthropic', 'ollama', 'mock'].includes(providerRaw)) {
          throw new Error('Invalid --provider, expected openai|anthropic|ollama|mock');
        }
        const result = await runLocalAgent({
          projectRoot: layout.projectRoot,
          requirement: options.requirement.trim(),
          ...(providerRaw
            ? { provider: providerRaw as 'openai' | 'anthropic' | 'ollama' | 'mock' }
            : {}),
          ...(options.model ? { model: options.model.trim() } : {}),
          modelPreference: (options.modelPreference ?? 'balanced') as
            | 'balanced'
            | 'quality'
            | 'cost'
        });

        const payload = {
          ok: result.ok,
          run_id: result.runId,
          run_dir: result.runDir,
          summary: result.summary
        };

        if (options.json) {
          writeJson(payload);
          if (!result.ok) process.exitCode = 1;
          return;
        }

        process.stdout.write(
          `run_id: ${payload.run_id}\nstatus: ${payload.summary.status}\nartifacts: ${payload.run_dir}\n`
        );
        if (!result.ok) {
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
      const summary = await readRunSummary(layout.projectRoot, options.id.trim());
      if (!summary) {
        throw new Error(`Run not found: ${options.id.trim()}`);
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
    .command('cancel')
    .description('Cancel a local run by writing a cancel token (best-effort)')
    .requiredOption('--id <runId>', 'Local run id')
    .option('--json', 'Output as JSON')
    .action(async (options: { id: string; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const runId = options.id.trim();
      await writeRunCancelToken(layout.projectRoot, runId);
      const payload = { ok: true, run_id: runId };
      if (options.json) {
        writeJson(payload);
        return;
      }
      process.stdout.write(`Canceled ${runId}\n`);
    });

  return cmd;
}
