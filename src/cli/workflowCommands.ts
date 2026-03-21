import { Command } from 'commander';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { resolveProjectLayout } from '../runtime/projectLayout.js';
import { resolveCloudClient, writeJson } from './cloudV2Common.js';
import { runLocalAgent } from '../agent/localAgent.js';

type WorkflowCadence = 'hourly' | 'daily' | 'weekly' | `${number}${'m' | 'h' | 'd' | 'w'}`;

type WorkflowSchedule = {
  id: string;
  name: string;
  requirement: string;
  cadence: WorkflowCadence;
  project_id: string | null;
  enabled: boolean;
  next_run_at: string;
  last_run_at: string | null;
  created_at: string;
  updated_at: string;
};

type WorkflowScheduleState = {
  schema_version: 1;
  schedules: WorkflowSchedule[];
};

const DEFAULT_STATE: WorkflowScheduleState = {
  schema_version: 1,
  schedules: []
};

function workflowSchedulePath(projectRoot: string): string {
  return path.join(projectRoot, '.cad', 'workflow-schedules.json');
}

async function readScheduleState(projectRoot: string): Promise<WorkflowScheduleState> {
  const filePath = workflowSchedulePath(projectRoot);
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<WorkflowScheduleState>;
    if (parsed.schema_version !== 1 || !Array.isArray(parsed.schedules)) return DEFAULT_STATE;
    return {
      schema_version: 1,
      schedules: parsed.schedules
        .map((item) => normalizeSchedule(item))
        .filter((item): item is WorkflowSchedule => item !== null)
    };
  } catch {
    return DEFAULT_STATE;
  }
}

async function writeScheduleState(
  projectRoot: string,
  state: WorkflowScheduleState
): Promise<void> {
  const filePath = workflowSchedulePath(projectRoot);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const ordered = {
    schema_version: 1 as const,
    schedules: state.schedules
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
  };
  await fs.writeFile(filePath, `${JSON.stringify(ordered, null, 2)}\n`, 'utf8');
}

function normalizeSchedule(input: unknown): WorkflowSchedule | null {
  if (!input || typeof input !== 'object') return null;
  const row = input as Record<string, unknown>;
  const id = typeof row.id === 'string' ? row.id.trim() : '';
  const name = typeof row.name === 'string' ? row.name.trim() : '';
  const requirement = typeof row.requirement === 'string' ? row.requirement.trim() : '';
  const cadence = typeof row.cadence === 'string' ? row.cadence.trim() : '';
  const nextRunAt = typeof row.next_run_at === 'string' ? row.next_run_at.trim() : '';
  const createdAt = typeof row.created_at === 'string' ? row.created_at.trim() : '';
  const updatedAt = typeof row.updated_at === 'string' ? row.updated_at.trim() : '';
  if (!id || !name || !requirement || !cadence || !nextRunAt || !createdAt || !updatedAt)
    return null;
  if (!isValidCadence(cadence)) return null;
  return {
    id,
    name,
    requirement,
    cadence,
    project_id:
      typeof row.project_id === 'string' && row.project_id.trim().length > 0
        ? row.project_id.trim()
        : null,
    enabled: Boolean(row.enabled),
    next_run_at: nextRunAt,
    last_run_at:
      typeof row.last_run_at === 'string' && row.last_run_at.trim().length > 0
        ? row.last_run_at.trim()
        : null,
    created_at: createdAt,
    updated_at: updatedAt
  };
}

function isValidCadence(value: string): value is WorkflowCadence {
  if (value === 'hourly' || value === 'daily' || value === 'weekly') return true;
  return /^([1-9]\d{0,4})(m|h|d|w)$/.test(value);
}

function cadenceToMs(cadence: WorkflowCadence): number {
  if (cadence === 'hourly') return 60 * 60 * 1000;
  if (cadence === 'daily') return 24 * 60 * 60 * 1000;
  if (cadence === 'weekly') return 7 * 24 * 60 * 60 * 1000;
  const match = /^([1-9]\d{0,4})(m|h|d|w)$/.exec(cadence);
  if (!match) throw new Error(`Unsupported cadence: ${cadence}`);
  const value = Number(match[1]);
  const unit = match[2];
  const unitMs =
    unit === 'm'
      ? 60 * 1000
      : unit === 'h'
        ? 60 * 60 * 1000
        : unit === 'd'
          ? 24 * 60 * 60 * 1000
          : 7 * 24 * 60 * 60 * 1000;
  return value * unitMs;
}

function nextRunAtIso(from: Date, cadence: WorkflowCadence): string {
  const ms = cadenceToMs(cadence);
  return new Date(from.getTime() + ms).toISOString();
}

type WorkflowRunMode = 'cloud' | 'local';

function parseRunMode(raw: string | undefined): WorkflowRunMode {
  const value = (raw ?? 'cloud').trim().toLowerCase();
  if (value === 'cloud' || value === 'local') return value;
  throw new Error(`Invalid --mode ${String(raw)}; expected cloud|local`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createWorkflowCommands(): Command {
  const cmd = new Command('workflow').description(
    '[experimental] Local-first workflow schedules and recurring autonomous runs'
  );

  cmd
    .command('schedule')
    .description('Create a recurring workflow schedule')
    .requiredOption('--name <name>', 'Schedule name')
    .requiredOption('--requirement <text>', 'Agent requirement to execute on each run')
    .option('--project <id>', 'Project id override (defaults to linked project)')
    .option('--cadence <value>', 'hourly|daily|weekly|<number><m|h|d|w>', 'daily')
    .option('--json', 'Output as JSON')
    .action(
      async (options: {
        name: string;
        requirement: string;
        project?: string;
        cadence: string;
        json?: boolean;
      }) => {
        const name = options.name.trim();
        if (name.length < 2) throw new Error('--name must be at least 2 characters');

        const requirement = options.requirement.trim();
        if (requirement.length < 8) throw new Error('--requirement must be at least 8 characters');

        const cadenceRaw = options.cadence.trim().toLowerCase();
        if (!isValidCadence(cadenceRaw)) {
          throw new Error('Invalid --cadence. Use hourly|daily|weekly|<number><m|h|d|w>.');
        }

        const layout = await resolveProjectLayout();
        const state = await readScheduleState(layout.projectRoot);
        const duplicate = state.schedules.find(
          (item) => item.name.toLowerCase() === name.toLowerCase() && item.enabled
        );
        if (duplicate) {
          throw new Error(
            `An enabled schedule named "${duplicate.name}" already exists (id=${duplicate.id}).`
          );
        }

        const now = new Date();
        const schedule: WorkflowSchedule = {
          id: randomUUID(),
          name,
          requirement,
          cadence: cadenceRaw,
          project_id: options.project?.trim() || null,
          enabled: true,
          next_run_at: nextRunAtIso(now, cadenceRaw),
          last_run_at: null,
          created_at: now.toISOString(),
          updated_at: now.toISOString()
        };
        state.schedules.push(schedule);
        await writeScheduleState(layout.projectRoot, state);

        if (options.json) {
          writeJson({ schedule });
          return;
        }
        process.stdout.write(
          `Scheduled workflow ${schedule.id} (${schedule.name}) cadence=${schedule.cadence} next_run_at=${schedule.next_run_at}\n`
        );
      }
    );

  cmd
    .command('list')
    .description('List configured workflow schedules')
    .option('--json', 'Output as JSON')
    .action(async (options: { json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const state = await readScheduleState(layout.projectRoot);

      if (options.json) {
        writeJson({ schedules: state.schedules });
        return;
      }
      for (const schedule of state.schedules) {
        process.stdout.write(
          `${schedule.id}\t${schedule.enabled ? 'enabled' : 'disabled'}\t${schedule.cadence}\t${schedule.name}\tnext=${schedule.next_run_at}\n`
        );
      }
    });

  cmd
    .command('disable')
    .description('Disable an existing schedule')
    .requiredOption('--id <scheduleId>', 'Schedule id')
    .option('--json', 'Output as JSON')
    .action(async (options: { id: string; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const state = await readScheduleState(layout.projectRoot);
      const id = options.id.trim();
      const target = state.schedules.find((item) => item.id === id);
      if (!target) throw new Error(`Schedule not found: ${id}`);

      target.enabled = false;
      target.updated_at = new Date().toISOString();
      await writeScheduleState(layout.projectRoot, state);

      if (options.json) {
        writeJson({ schedule: target });
        return;
      }
      process.stdout.write(`Disabled workflow schedule ${target.id} (${target.name})\n`);
    });

  cmd
    .command('run-due')
    .description('Execute all currently due workflow schedules')
    .option('--limit <n>', 'Max schedules to execute', (value) => Number(value), 10)
    .option('--mode <mode>', 'Run mode: cloud|local', 'cloud')
    .option('--dry-run', 'Show due schedules without executing')
    .option('--json', 'Output as JSON')
    .action(async (options: { limit: number; mode?: string; dryRun?: boolean; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const state = await readScheduleState(layout.projectRoot);
      const now = new Date();
      const due = state.schedules
        .filter((item) => item.enabled && Date.parse(item.next_run_at) <= now.getTime())
        .sort((a, b) => Date.parse(a.next_run_at) - Date.parse(b.next_run_at))
        .slice(0, Math.max(1, options.limit));

      if (options.dryRun) {
        const payload = { dry_run: true, due_count: due.length, schedules: due };
        if (options.json) {
          writeJson(payload);
          return;
        }
        process.stdout.write(`Due schedules: ${due.length}\n`);
        for (const schedule of due) {
          process.stdout.write(`${schedule.id}\t${schedule.name}\tnext=${schedule.next_run_at}\n`);
        }
        return;
      }

      const mode = parseRunMode(options.mode);

      const executed: Array<{
        schedule_id: string;
        run_id: string | null;
        project_id: string | null;
        status: 'created' | 'skipped';
        reason?: string;
        outcome?: 'completed' | 'failed';
      }> = [];

      if (mode === 'cloud') {
        const { client, projectId: linkedProjectId } = await resolveCloudClient({
          requireProjectId: false
        });

        for (const schedule of due) {
          const resolvedProject = schedule.project_id ?? linkedProjectId;
          if (!resolvedProject) {
            executed.push({
              schedule_id: schedule.id,
              run_id: null,
              project_id: null,
              status: 'skipped',
              reason: 'missing project id (schedule.project_id and linked project are both unset)'
            });
            continue;
          }

          const created = await client.createAgentRun({
            projectId: resolvedProject,
            requirement: schedule.requirement,
            metadata: {
              workflow_schedule_id: schedule.id,
              workflow_schedule_name: schedule.name
            }
          });

          schedule.last_run_at = now.toISOString();
          schedule.next_run_at = nextRunAtIso(now, schedule.cadence);
          schedule.updated_at = now.toISOString();

          executed.push({
            schedule_id: schedule.id,
            run_id: created.run.id,
            project_id: resolvedProject,
            status: 'created'
          });
        }
      } else {
        for (const schedule of due) {
          const created = await runLocalAgent({
            projectRoot: layout.projectRoot,
            requirement: schedule.requirement
          });

          schedule.last_run_at = now.toISOString();
          schedule.next_run_at = nextRunAtIso(now, schedule.cadence);
          schedule.updated_at = now.toISOString();

          executed.push({
            schedule_id: schedule.id,
            run_id: created.runId,
            project_id: null,
            status: 'created',
            outcome: created.ok ? 'completed' : 'failed'
          });
        }
      }

      await writeScheduleState(layout.projectRoot, state);

      const payload = {
        dry_run: false,
        mode,
        executed_count: executed.filter((item) => item.status === 'created').length,
        skipped_count: executed.filter((item) => item.status === 'skipped').length,
        results: executed
      };

      if (options.json) {
        writeJson(payload);
        return;
      }
      process.stdout.write(
        `Executed ${payload.executed_count} schedule(s), skipped ${payload.skipped_count}\n`
      );
      for (const item of payload.results) {
        if (item.status === 'created') {
          process.stdout.write(
            `${item.schedule_id}\tcreated\tproject=${item.project_id ?? ''}\trun=${item.run_id}${item.outcome ? `\t${item.outcome}` : ''}\n`
          );
        } else {
          process.stdout.write(
            `${item.schedule_id}\tskipped\t${item.reason ?? 'unknown reason'}\n`
          );
        }
      }
    });

  cmd
    .command('daemon')
    .description('Run a long-lived scheduler that executes due workflows on an interval')
    .option('--mode <mode>', 'Run mode: cloud|local', 'cloud')
    .option(
      '--interval-ms <n>',
      'Scheduler tick interval in milliseconds',
      (value) => Number(value),
      30_000
    )
    .option('--limit <n>', 'Max schedules to execute per tick', (value) => Number(value), 10)
    .option('--once', 'Run a single tick then exit')
    .option('--json', 'Output tick results as JSON')
    .action(
      async (options: {
        mode?: string;
        intervalMs: number;
        limit: number;
        once?: boolean;
        json?: boolean;
      }) => {
        const mode = parseRunMode(options.mode);
        const intervalMs = Math.max(1000, Math.floor(options.intervalMs));
        const limit = Math.max(1, Math.floor(options.limit));
        const layout = await resolveProjectLayout();

        let stop = false;
        const onSignal = () => {
          stop = true;
        };
        process.on('SIGINT', onSignal);
        process.on('SIGTERM', onSignal);

        const tick = async (): Promise<void> => {
          const state = await readScheduleState(layout.projectRoot);
          const now = new Date();
          const due = state.schedules
            .filter((item) => item.enabled && Date.parse(item.next_run_at) <= now.getTime())
            .sort((a, b) => Date.parse(a.next_run_at) - Date.parse(b.next_run_at))
            .slice(0, limit);

          if (due.length === 0) {
            if (!options.json) process.stdout.write(`tick\t${now.toISOString()}\tdue=0\n`);
            return;
          }

          const results: Array<Record<string, unknown>> = [];
          if (mode === 'cloud') {
            const { client, projectId: linkedProjectId } = await resolveCloudClient({
              requireProjectId: false
            });
            for (const schedule of due) {
              const resolvedProject = schedule.project_id ?? linkedProjectId;
              if (!resolvedProject) {
                results.push({
                  schedule_id: schedule.id,
                  status: 'skipped',
                  reason: 'missing project id'
                });
                continue;
              }
              const created = await client.createAgentRun({
                projectId: resolvedProject,
                requirement: schedule.requirement,
                metadata: {
                  workflow_schedule_id: schedule.id,
                  workflow_schedule_name: schedule.name
                }
              });
              schedule.last_run_at = now.toISOString();
              schedule.next_run_at = nextRunAtIso(now, schedule.cadence);
              schedule.updated_at = now.toISOString();
              results.push({
                schedule_id: schedule.id,
                status: 'created',
                project_id: resolvedProject,
                run_id: created.run.id
              });
            }
          } else {
            for (const schedule of due) {
              const created = await runLocalAgent({
                projectRoot: layout.projectRoot,
                requirement: schedule.requirement
              });
              schedule.last_run_at = now.toISOString();
              schedule.next_run_at = nextRunAtIso(now, schedule.cadence);
              schedule.updated_at = now.toISOString();
              results.push({
                schedule_id: schedule.id,
                status: 'created',
                run_id: created.runId,
                outcome: created.ok ? 'completed' : 'failed'
              });
            }
          }

          await writeScheduleState(layout.projectRoot, state);
          const payload = {
            ts: now.toISOString(),
            mode,
            due_count: due.length,
            results
          };
          if (options.json) {
            writeJson(payload);
            return;
          }
          process.stdout.write(`tick\t${payload.ts}\tdue=${payload.due_count}\n`);
        };

        await tick();
        if (options.once) return;

        while (!stop) {
          await sleep(intervalMs);
          await tick();
        }
      }
    );

  return cmd;
}
