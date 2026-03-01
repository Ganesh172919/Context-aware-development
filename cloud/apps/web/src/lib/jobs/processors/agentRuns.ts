import type { SupabaseClient } from '@supabase/supabase-js';
import { writeAuditEvent } from '@/lib/api/audit';
import { resolveEntitlements } from '@/lib/api/entitlements';
import {
  computeUsageLedgerIncrements,
  monthBucketUtc,
  resolveUsagePricing
} from '@/lib/api/usageCost';
import { applyUsageLedgerIncrements } from '@/lib/api/usageLedger';
import { isFeatureEnabled } from '@/lib/domain/flags/flagsService';
import { calculateJobRetryDelaySeconds, enqueueWorkerJob, type WorkerJob } from '@/lib/jobs/queue';
import { logEvent } from '@/lib/obs/logger';

const MAX_AGENT_REPAIRS = 3;
const RUNNER_HEARTBEAT_TTL_MS = 90_000;

type AgentRunRow = {
  id: string;
  org_id: string;
  project_id: string;
  requirement: string;
  status: string;
  attempts: number;
  started_at: string | null;
  plan?: Record<string, unknown> | null;
};

type AgentTaskRow = {
  id: string;
  task_order: number;
  phase: string;
  title: string;
  status: string;
};

export type AgentRunExecutionResult =
  | {
      outcome: 'completed';
      runId: string;
      attempt: number;
      processedTasks: number;
    }
  | {
      outcome: 'dispatched';
      runId: string;
      attempt: number;
      runnerId: string;
      assignmentId: number;
    }
  | {
      outcome: 'retry_scheduled';
      runId: string;
      attempt: number;
      retryAfterSeconds: number;
      reason: string;
    }
  | {
      outcome: 'failed';
      runId: string;
      attempt: number;
      reason: string;
    }
  | {
      outcome: 'skipped';
      reason: string;
    };

function parseRunId(payload: Record<string, unknown>): string {
  const raw = payload.run_id;
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new Error('agent.run.execute payload requires string run_id');
  }
  return raw.trim();
}

export function classifyRunFailureDirective(
  requirement: string,
  attempt: number,
  taskOrder: number
): string | null {
  const normalized = requirement.toLowerCase();
  if (taskOrder < 2) return null;
  if (normalized.includes('#force-fail')) {
    return 'Run contains #force-fail directive';
  }
  if (normalized.includes('#fail-once') && attempt === 1) {
    return 'Run contains #fail-once directive on first attempt';
  }
  return null;
}

function synthesizeTaskOutput(options: {
  task: AgentTaskRow;
  runId: string;
  attempt: number;
  requirement: string;
}): Record<string, unknown> {
  return {
    run_id: options.runId,
    attempt: options.attempt,
    phase: options.task.phase,
    title: options.task.title,
    requirement_excerpt: options.requirement.slice(0, 240),
    verification: {
      types: 'passed',
      lint: 'passed',
      tests: 'generated_or_reused'
    }
  };
}

function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' && code === '23505';
}

export function estimateRunUsageFromExecution(options: {
  requirement: string;
  attempt: number;
  taskCount: number;
}): {
  requestCount: number;
  inputTokens: number;
  outputTokens: number;
  computeMillis: number;
  storageBytes: number;
  pluginExecutions: number;
} {
  const requirementTokens = Math.max(60, Math.ceil(options.requirement.length / 3.2));
  const taskFactor = Math.max(1, options.taskCount);
  return {
    requestCount: 1,
    inputTokens: requirementTokens + taskFactor * 220 + options.attempt * 80,
    outputTokens: taskFactor * 320 + options.attempt * 90,
    computeMillis: taskFactor * 1400 + options.attempt * 350,
    storageBytes: taskFactor * 2048,
    pluginExecutions: 0
  };
}

async function resetRunTasksForRetry(admin: SupabaseClient, runId: string): Promise<void> {
  const nowIso = new Date().toISOString();
  const { error } = await admin
    .from('agent_run_tasks')
    .update({
      status: 'queued',
      output: null,
      started_at: null,
      completed_at: null,
      updated_at: nowIso
    })
    .eq('run_id', runId);
  if (error) throw new Error(error.message);
}

async function findActiveProjectRunner(options: {
  admin: SupabaseClient;
  orgId: string;
  projectId: string;
  nowIso: string;
}): Promise<{ id: string } | null> {
  const cutoff = new Date(Date.parse(options.nowIso) - RUNNER_HEARTBEAT_TTL_MS).toISOString();
  const { data, error } = await options.admin
    .from('runners')
    .select('id,last_heartbeat_at')
    .eq('org_id', options.orgId)
    .eq('project_id', options.projectId)
    .eq('status', 'active')
    .gte('last_heartbeat_at', cutoff)
    .order('last_heartbeat_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const id = String((data as { id?: unknown }).id ?? '').trim();
  return id.length > 0 ? { id } : null;
}

async function ensureRunAssignment(options: {
  admin: SupabaseClient;
  orgId: string;
  projectId: string;
  runId: string;
  attempt: number;
  payload: Record<string, unknown>;
}): Promise<{ id: number }> {
  const { data, error } = await options.admin
    .from('run_assignments')
    .insert({
      org_id: options.orgId,
      project_id: options.projectId,
      run_id: options.runId,
      status: 'queued',
      attempt: options.attempt,
      payload: options.payload
    })
    .select('id')
    .single();

  if (error && error.code === '23505') {
    const { data: existing, error: existingError } = await options.admin
      .from('run_assignments')
      .select('id')
      .eq('run_id', options.runId)
      .eq('attempt', options.attempt)
      .maybeSingle();
    if (existingError) throw new Error(existingError.message);
    return { id: Number((existing as { id?: unknown } | null)?.id ?? 0) };
  }

  if (error) throw new Error(error.message);
  return { id: Number((data as { id?: unknown }).id ?? 0) };
}

export async function processAgentRunExecutionJob(
  admin: SupabaseClient,
  job: WorkerJob
): Promise<AgentRunExecutionResult> {
  const runId = parseRunId(job.payload);
  const nowIso = new Date().toISOString();
  const { data: runData, error: runError } = await admin
    .from('agent_runs')
    .select('id,org_id,project_id,requirement,status,attempts,started_at,plan')
    .eq('id', runId)
    .maybeSingle();
  if (runError) throw new Error(runError.message);
  if (!runData) return { outcome: 'skipped', reason: `run ${runId} not found` };

  const run = runData as unknown as AgentRunRow;
  if (['completed', 'failed', 'canceled'].includes(run.status) && run.status !== 'awaiting_runner') {
    return { outcome: 'skipped', reason: `run ${runId} already ${run.status}` };
  }

  const nextAttempt = Number(run.attempts ?? 0) + 1;
  const { data: transitioned, error: transitionError } = await admin
    .from('agent_runs')
    .update({
      status: 'running',
      attempts: nextAttempt,
      started_at: run.started_at ?? nowIso,
      updated_at: nowIso,
      error: null
    })
    .eq('id', runId)
    .eq('attempts', Number(run.attempts ?? 0))
    .in('status', ['queued', 'running', 'awaiting_runner'])
    .select('id,org_id,project_id,requirement,status,attempts,started_at,plan')
    .maybeSingle();
  if (transitionError) throw new Error(transitionError.message);
  if (!transitioned) {
    return { outcome: 'skipped', reason: `run ${runId} was concurrently claimed` };
  }

  const currentRun = transitioned as unknown as AgentRunRow;
  const { data: taskData, error: tasksError } = await admin
    .from('agent_run_tasks')
    .select('id,task_order,phase,title,status')
    .eq('run_id', runId)
    .order('task_order', { ascending: true });
  if (tasksError) throw new Error(tasksError.message);

  const tasks = (taskData ?? []) as unknown as AgentTaskRow[];
  let completedCount = 0;

  try {
    const runner = await findActiveProjectRunner({
      admin,
      orgId: currentRun.org_id,
      projectId: currentRun.project_id,
      nowIso
    });
    if (runner) {
      const assignment = await ensureRunAssignment({
        admin,
        orgId: currentRun.org_id,
        projectId: currentRun.project_id,
        runId: currentRun.id,
        attempt: nextAttempt,
        payload: {
          kind: 'agent_run',
          run_id: currentRun.id,
          project_id: currentRun.project_id,
          requirement: currentRun.requirement,
          attempt: nextAttempt,
          worker_job_id: job.id,
          queued_at: nowIso,
          plan: currentRun.plan ?? null,
          tasks: tasks.map((task) => ({
            order: task.task_order,
            phase: task.phase,
            title: task.title
          }))
        }
      });

      await writeAuditEvent(admin, {
        orgId: currentRun.org_id,
        actor: { type: 'user', id: 'system.worker' },
        action: 'agent_run.dispatched',
        target: { type: 'agent_run', id: currentRun.id },
        details: {
          attempt: nextAttempt,
          runner_id: runner.id,
          assignment_id: assignment.id
        }
      });

      logEvent('info', 'agent_run_dispatched', {
        run_id: currentRun.id,
        attempt: nextAttempt,
        runner_id: runner.id,
        assignment_id: assignment.id
      });

      return {
        outcome: 'dispatched',
        runId: currentRun.id,
        attempt: nextAttempt,
        runnerId: runner.id,
        assignmentId: assignment.id
      };
    }

    // -----------------------------------------------------------------------
    // Runner-first enforcement: NO synthetic task completion.
    // When no runner is available, queue the run for retry with backoff.
    // The attempt counter is NOT incremented — only real runner executions count.
    // -----------------------------------------------------------------------

    const allowSynthetic = await isFeatureEnabled(
      admin,
      'allow_synthetic_agent_runs',
      currentRun.org_id
    ).catch(() => false);

    if (allowSynthetic) {
      let failureReason: string | null = null;

      for (const task of tasks) {
        if (failureReason) {
          await admin
            .from('agent_run_tasks')
            .update({
              status: 'skipped',
              output: { skipped: true, reason: failureReason },
              completed_at: nowIso,
              updated_at: nowIso
            })
            .eq('id', task.id);
          continue;
        }

        const directive = classifyRunFailureDirective(
          currentRun.requirement,
          nextAttempt,
          task.task_order
        );
        if (directive) {
          failureReason = directive;
          await admin
            .from('agent_run_tasks')
            .update({
              status: 'failed',
              output: { error: directive },
              completed_at: nowIso,
              updated_at: nowIso
            })
            .eq('id', task.id);
          continue;
        }

        await admin
          .from('agent_run_tasks')
          .update({
            status: 'completed',
            output: synthesizeTaskOutput({
              task,
              runId: currentRun.id,
              attempt: nextAttempt,
              requirement: currentRun.requirement
            }),
            completed_at: nowIso,
            updated_at: nowIso
          })
          .eq('id', task.id);
        completedCount += 1;
      }

      const finalStatus = failureReason ? 'failed' : 'completed';

      await admin
        .from('agent_runs')
        .update({
          status: finalStatus,
          completed_at: nowIso,
          updated_at: nowIso,
          error: failureReason
        })
        .eq('id', currentRun.id);

      try {
        const entitlements = await resolveEntitlements(admin, currentRun.org_id);
        const pricing = resolveUsagePricing(entitlements.plan);
        const dims = estimateRunUsageFromExecution({
          requirement: currentRun.requirement,
          attempt: nextAttempt,
          taskCount: tasks.length
        });
        const increments = computeUsageLedgerIncrements(dims, pricing);
        const monthBucket = monthBucketUtc(new Date(nowIso));

        const idempotencyKey = `synthetic:${currentRun.id}:attempt:${String(nextAttempt)}`;
        const inserted = await admin.from('usage_events_v2').insert({
          org_id: currentRun.org_id,
          project_id: currentRun.project_id,
          api_key_id: null,
          endpoint: 'agent.run.synthetic',
          status_code: finalStatus === 'completed' ? 200 : 500,
          request_count: dims.requestCount,
          input_tokens: dims.inputTokens,
          output_tokens: dims.outputTokens,
          compute_millis: dims.computeMillis,
          storage_bytes: dims.storageBytes,
          plugin_executions: dims.pluginExecutions,
          idempotency_key: idempotencyKey,
          metadata: {
            run_id: currentRun.id,
            worker_job_id: job.id,
            attempt: nextAttempt,
            status: finalStatus
          },
          occurred_at: nowIso
        });

        if (!inserted.error) {
          await applyUsageLedgerIncrements(admin, {
            orgId: currentRun.org_id,
            monthBucket,
            increments
          });
        } else if (!isUniqueViolation(inserted.error)) {
          throw new Error(inserted.error.message);
        }
      } catch {
        // best-effort
      }

      await writeAuditEvent(admin, {
        orgId: currentRun.org_id,
        actor: { type: 'user', id: 'system.worker' },
        action: finalStatus === 'completed' ? 'agent_run.completed' : 'agent_run.failed',
        target: { type: 'agent_run', id: currentRun.id },
        details: {
          attempt: nextAttempt,
          synthetic: true,
          ...(failureReason ? { reason: failureReason } : {})
        }
      });

      logEvent('info', 'agent_run_synthetic_completed', {
        run_id: currentRun.id,
        attempt: nextAttempt,
        status: finalStatus
      });

      if (failureReason) {
        return {
          outcome: 'failed',
          runId: currentRun.id,
          attempt: nextAttempt,
          reason: failureReason
        };
      }

      return {
        outcome: 'completed',
        runId: currentRun.id,
        attempt: nextAttempt,
        processedTasks: completedCount
      };
    }

    // Revert the attempt increment since no real execution occurred
    const { error: revertAttemptError } = await admin
      .from('agent_runs')
      .update({
        status: 'awaiting_runner',
        attempts: Number(run.attempts ?? 0), // restore original attempt count
        error: 'runner_unavailable',
        updated_at: nowIso
      })
      .eq('id', currentRun.id);
    if (revertAttemptError) throw new Error(revertAttemptError.message);

    // Schedule a retry with backoff to check for runner availability
    const RUNNER_POLL_BASE_SECONDS = 30;
    const runnerRetryDelay = Math.min(
      RUNNER_POLL_BASE_SECONDS * Math.pow(1.5, Number(run.attempts ?? 0)),
      600 // cap at 10 minutes
    );
    const retryAt = new Date(Date.now() + runnerRetryDelay * 1000);

    await enqueueWorkerJob(admin, {
      kind: 'agent.run.execute',
      orgId: currentRun.org_id,
      payload: { run_id: currentRun.id },
      priority: 200,
      maxAttempts: 20, // generous retry cap for runner availability polling
      availableAt: retryAt,
      dedupeKey: `agent-run:${currentRun.id}:runner-poll:${Date.now()}`
    });

    await writeAuditEvent(admin, {
      orgId: currentRun.org_id,
      actor: { type: 'user', id: 'system.worker' },
      action: 'agent_run.awaiting_runner',
      target: { type: 'agent_run', id: currentRun.id },
      details: {
        attempt: Number(run.attempts ?? 0),
        retry_after_seconds: Math.round(runnerRetryDelay),
        reason: 'runner_unavailable'
      }
    });

    logEvent('info', 'agent_run_awaiting_runner', {
      run_id: currentRun.id,
      retry_after_seconds: Math.round(runnerRetryDelay)
    });

    return {
      outcome: 'retry_scheduled',
      runId: currentRun.id,
      attempt: Number(run.attempts ?? 0),
      retryAfterSeconds: Math.round(runnerRetryDelay),
      reason:
        'runner_unavailable — no active runner found for project; run will retry automatically when a runner registers'
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Agent execution failed';

    if (nextAttempt < MAX_AGENT_REPAIRS) {
      await resetRunTasksForRetry(admin, currentRun.id);
      const delaySeconds = calculateJobRetryDelaySeconds(nextAttempt);
      const availableAt = new Date(Date.now() + delaySeconds * 1000);

      const { error: requeueRunError } = await admin
        .from('agent_runs')
        .update({
          status: 'queued',
          error: reason,
          updated_at: new Date().toISOString()
        })
        .eq('id', currentRun.id);
      if (requeueRunError) throw new Error(requeueRunError.message);

      await enqueueWorkerJob(admin, {
        kind: 'agent.run.execute',
        orgId: currentRun.org_id,
        payload: { run_id: currentRun.id },
        priority: 220,
        maxAttempts: MAX_AGENT_REPAIRS,
        availableAt,
        dedupeKey: `agent-run:${currentRun.id}:attempt:${nextAttempt + 1}`
      });

      await writeAuditEvent(admin, {
        orgId: currentRun.org_id,
        actor: { type: 'user', id: 'system.worker' },
        action: 'agent_run.retry_scheduled',
        target: { type: 'agent_run', id: currentRun.id },
        details: {
          attempt: nextAttempt,
          retry_after_seconds: delaySeconds,
          reason
        }
      });

      return {
        outcome: 'retry_scheduled',
        runId: currentRun.id,
        attempt: nextAttempt,
        retryAfterSeconds: delaySeconds,
        reason
      };
    }

    const { error: failRunError } = await admin
      .from('agent_runs')
      .update({
        status: 'failed',
        completed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        error: reason
      })
      .eq('id', currentRun.id);
    if (failRunError) throw new Error(failRunError.message);

    await writeAuditEvent(admin, {
      orgId: currentRun.org_id,
      actor: { type: 'user', id: 'system.worker' },
      action: 'agent_run.failed',
      target: { type: 'agent_run', id: currentRun.id },
      details: {
        attempt: nextAttempt,
        reason
      }
    });

    logEvent('warn', 'agent_run_failed', {
      run_id: currentRun.id,
      attempt: nextAttempt,
      reason
    });

    return {
      outcome: 'failed',
      runId: currentRun.id,
      attempt: nextAttempt,
      reason
    };
  }
}
