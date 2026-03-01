import { Command } from 'commander';
import fs from 'node:fs/promises';
import process from 'node:process';
import { resolveCloudClient, writeJson } from './cloudV2Common.js';
import type { CloudAgentRunArtifactKind, CloudAgentRunStatus } from '../cloud/cloudClient.js';

function asStatus(value: string | undefined): CloudAgentRunStatus | undefined {
  const normalized = (value ?? '').trim();
  if (!normalized) return undefined;
  if (
    normalized === 'queued' ||
    normalized === 'running' ||
    normalized === 'completed' ||
    normalized === 'failed' ||
    normalized === 'canceled'
  ) {
    return normalized;
  }
  return undefined;
}

function asArtifactKind(value: string): CloudAgentRunArtifactKind | null {
  const normalized = value.trim();
  if (normalized === 'patch.diff') return 'patch.diff';
  if (normalized === 'evidence.json') return 'evidence.json';
  return null;
}

function clampAttempt(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 1;
  return Math.max(1, Math.min(20, Math.floor(n)));
}

export function createRunCommands(): Command {
  const cmd = new Command('runs').description('Agent runs (Cloud v3)');

  cmd
    .command('list')
    .description('List agent runs')
    .option('--project <id>', 'Filter by project id (defaults to linked Cloud project)')
    .option('--status <status>', 'Filter status: queued|running|completed|failed|canceled')
    .option('--limit <n>', 'Maximum runs to return', (value) => Number(value), 25)
    .option('--json', 'Output as JSON')
    .action(
      async (options: { project?: string; status?: string; limit: number; json?: boolean }) => {
        const { client, projectId } = await resolveCloudClient();
        const resolvedProjectId = options.project?.trim() || projectId || null;
        const resolvedStatus = asStatus(options.status);
        const runs = await client.listAgentRuns({
          apiVersion: 'v3',
          limit: options.limit,
          ...(resolvedProjectId ? { projectId: resolvedProjectId } : {}),
          ...(resolvedStatus ? { status: resolvedStatus } : {})
        });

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
    .command('get')
    .description('Get agent run details')
    .requiredOption('--id <runId>', 'Agent run id')
    .option('--json', 'Output as JSON')
    .action(async (options: { id: string; json?: boolean }) => {
      const { client } = await resolveCloudClient();
      const details = await client.getAgentRun(options.id.trim(), { apiVersion: 'v3' });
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

  cmd
    .command('artifact')
    .description('Download a run artifact (patch.diff or evidence.json)')
    .requiredOption('--id <runId>', 'Agent run id')
    .requiredOption('--kind <kind>', 'Artifact kind: patch.diff|evidence.json')
    .option('--attempt <n>', 'Attempt number (default: 1)', (value) => Number(value), 1)
    .option('--out <path>', 'Write artifact to file (default: stdout)')
    .option('--json', 'Output metadata as JSON')
    .action(
      async (options: {
        id: string;
        kind: string;
        attempt: number;
        out?: string;
        json?: boolean;
      }) => {
        const kind = asArtifactKind(options.kind);
        if (!kind) throw new Error('Invalid --kind, expected patch.diff|evidence.json');

        const { client } = await resolveCloudClient();
        const artifact = await client.downloadAgentRunArtifact(options.id.trim(), kind, {
          attempt: clampAttempt(options.attempt)
        });

        if (options.out) {
          await fs.writeFile(options.out, artifact.bytes);
          const payload = {
            ok: true,
            run_id: options.id.trim(),
            kind: artifact.kind,
            attempt: artifact.attempt,
            sha256: artifact.artifact_sha256,
            size_bytes: artifact.artifact_size_bytes,
            content_type: artifact.content_type,
            out: options.out
          };
          if (options.json) {
            writeJson(payload);
            return;
          }
          process.stdout.write(`Wrote ${payload.out}\n`);
          return;
        }

        if (options.json) {
          writeJson({
            ok: true,
            run_id: options.id.trim(),
            kind: artifact.kind,
            attempt: artifact.attempt,
            sha256: artifact.artifact_sha256,
            size_bytes: artifact.artifact_size_bytes,
            content_type: artifact.content_type,
            streamed_to_stdout: true
          });
          return;
        }

        process.stdout.write(artifact.bytes);
      }
    );

  return cmd;
}
