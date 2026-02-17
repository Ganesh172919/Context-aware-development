import { Command } from 'commander';
import process from 'node:process';
import { resolveCloudClient, writeJson } from './cloudV2Common.js';

export function createAgentCommands(): Command {
  const cmd = new Command('agent').description('Autonomous agent run workflows (Cloud v2)');

  cmd
    .command('list')
    .description('List autonomous agent runs')
    .option('--project <id>', 'Filter by project id (defaults to linked Cloud project)')
    .option('--status <status>', 'Filter status: queued|running|completed|failed|canceled')
    .option('--limit <n>', 'Maximum runs to return', (value) => Number(value), 25)
    .option('--json', 'Output as JSON')
    .action(async (options: { project?: string; status?: string; limit: number; json?: boolean }) => {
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
    });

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

  return cmd;
}
