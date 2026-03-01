export const runtime = 'nodejs';

import { z } from 'zod';
import { requireInternalApiAuth } from '@/lib/api/internalAuth';
import { enqueueWorkerJob } from '@/lib/jobs/queue';
import { dispatchWorkflow, findDueCronWorkflows } from '@/lib/domain/workflows/workflowService';
import { logEvent } from '@/lib/obs/logger';
import { createAdminClient } from '@/lib/supabase/admin';

const BodySchema = z
  .object({
    include_agent_backfill: z.boolean().default(true),
    limit_agent_backfill: z.number().int().min(1).max(2000).default(500),
    include_workflows: z.boolean().default(true),
    limit_workflow_dispatch: z.number().int().min(1).max(5000).default(500)
  })
  .strict();

type AgentRunBackfillRow = {
  id: string;
  org_id: string;
  attempts: number;
};

const WORKER_JOB_LEASE_TTL_MS = 10 * 60_000;
const RUN_ASSIGNMENT_LEASE_TTL_MS = 3 * 60_000;
const LEASE_RECOVERY_LIMIT = 500;

function dayBucketUtc(now: Date): string {
  return now.toISOString().slice(0, 10);
}

function minuteBucketUtcIso(now: Date): string {
  return new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate(),
      now.getUTCHours(),
      now.getUTCMinutes(),
      0,
      0
    )
  ).toISOString();
}

function runIdFromPayload(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const value = (payload as Record<string, unknown>).run_id;
  if (typeof value !== 'string' || value.trim().length === 0) return null;
  return value.trim();
}

async function recoverStaleWorkerJobs(admin: ReturnType<typeof createAdminClient>, now: Date): Promise<{
  retryable: number;
  dead_letter: number;
}> {
  const cutoffIso = new Date(now.getTime() - WORKER_JOB_LEASE_TTL_MS).toISOString();
  const { data, error } = await admin
    .from('worker_jobs')
    .select('id,attempts,max_attempts,kind,locked_at,locked_by')
    .eq('status', 'running')
    .lt('locked_at', cutoffIso)
    .order('locked_at', { ascending: true })
    .limit(LEASE_RECOVERY_LIMIT);

  if (error) throw new Error(error.message);

  const retryIds: number[] = [];
  const deadIds: number[] = [];
  for (const row of (data ?? []) as any[]) {
    const id = Number(row.id ?? 0);
    if (!Number.isFinite(id) || id <= 0) continue;
    const attempts = Number(row.attempts ?? 0);
    const maxAttempts = Number(row.max_attempts ?? 0);
    if (Number.isFinite(attempts) && Number.isFinite(maxAttempts) && attempts >= maxAttempts) {
      deadIds.push(id);
    } else {
      retryIds.push(id);
    }
  }

  const nowIso = now.toISOString();

  if (retryIds.length > 0) {
    const { error: updateError } = await admin
      .from('worker_jobs')
      .update({
        status: 'retryable',
        available_at: nowIso,
        locked_at: null,
        locked_by: null,
        last_error: 'lease_expired',
        updated_at: nowIso
      })
      .in('id', retryIds)
      .eq('status', 'running');
    if (updateError) throw new Error(updateError.message);
  }

  if (deadIds.length > 0) {
    const { error: updateError } = await admin
      .from('worker_jobs')
      .update({
        status: 'dead_letter',
        completed_at: nowIso,
        locked_at: null,
        locked_by: null,
        last_error: 'lease_expired',
        updated_at: nowIso
      })
      .in('id', deadIds)
      .eq('status', 'running');
    if (updateError) throw new Error(updateError.message);
  }

  return { retryable: retryIds.length, dead_letter: deadIds.length };
}

async function recoverStaleRunAssignments(admin: ReturnType<typeof createAdminClient>, now: Date): Promise<{
  requeued: number;
}> {
  const claimedCutoffIso = new Date(now.getTime() - RUN_ASSIGNMENT_LEASE_TTL_MS).toISOString();
  const heartbeatCutoffIso = new Date(now.getTime() - RUN_ASSIGNMENT_LEASE_TTL_MS).toISOString();

  const { data, error } = await admin
    .from('run_assignments')
    .select('id,org_id,run_id,project_id,attempt,runner_id,claimed_at,runners(last_heartbeat_at,status)')
    .eq('status', 'claimed')
    .lt('claimed_at', claimedCutoffIso)
    .order('claimed_at', { ascending: true })
    .limit(LEASE_RECOVERY_LIMIT);
  if (error) throw new Error(error.message);

  const staleIds: number[] = [];
  const runIds: string[] = [];
  for (const row of (data ?? []) as any[]) {
    const id = Number(row.id ?? 0);
    if (!Number.isFinite(id) || id <= 0) continue;

    const runnerStatus = String(row.runners?.status ?? 'active');
    const lastHeartbeat = row.runners?.last_heartbeat_at ? String(row.runners.last_heartbeat_at) : '';
    const heartbeatOk = lastHeartbeat ? Date.parse(lastHeartbeat) >= Date.parse(heartbeatCutoffIso) : false;

    if (runnerStatus !== 'active' || !heartbeatOk) {
      staleIds.push(id);
      const runId = String(row.run_id ?? '').trim();
      if (runId) runIds.push(runId);
    }
  }

  if (staleIds.length === 0) return { requeued: 0 };

  const nowIso = now.toISOString();

  const { error: updateError } = await admin
    .from('run_assignments')
    .update({
      status: 'queued',
      runner_id: null,
      claimed_at: null,
      assigned_at: nowIso,
      updated_at: nowIso,
      last_error: 'runner_lease_expired'
    })
    .in('id', staleIds)
    .eq('status', 'claimed');
  if (updateError) throw new Error(updateError.message);

  if (runIds.length > 0) {
    await admin
      .from('agent_runs')
      .update({
        status: 'awaiting_runner',
        updated_at: nowIso,
        error: 'runner_lease_expired'
      })
      .in('id', runIds)
      .eq('status', 'running');
  }

  return { requeued: staleIds.length };
}

export async function POST(request: Request): Promise<Response> {
  const auth = requireInternalApiAuth(request);
  if (!auth.ok) return auth.response;

  const body = await request.json().catch(() => ({}));
  const parsed = BodySchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: 'Invalid request' },
      { status: 400, headers: { 'x-request-id': auth.requestId } }
    );
  }

  const admin = createAdminClient();
  const now = new Date();
  const dayBucket = dayBucketUtc(now);

  const [workerLeaseRecovery, assignmentLeaseRecovery] = await Promise.all([
    recoverStaleWorkerJobs(admin, now),
    recoverStaleRunAssignments(admin, now)
  ]);

  const usageJob = await enqueueWorkerJob(admin, {
    kind: 'usage.overage_alerts',
    payload: { scheduler_day: dayBucket },
    priority: 120,
    maxAttempts: 3,
    dedupeKey: `usage-overage-alerts:${dayBucket}`
  });
  const dunningJob = await enqueueWorkerJob(admin, {
    kind: 'billing.dunning_scan',
    payload: { scheduler_day: dayBucket },
    priority: 120,
    maxAttempts: 3,
    dedupeKey: `billing-dunning:${dayBucket}`
  });
  const abuseJob = await enqueueWorkerJob(admin, {
    kind: 'abuse.scan',
    payload: { scheduler_day: dayBucket, window_minutes: 60 },
    priority: 140,
    maxAttempts: 3,
    dedupeKey: `abuse-scan:${dayBucket}`
  });
  const stripeUsageJob = await enqueueWorkerJob(admin, {
    kind: 'billing.stripe_usage_report',
    payload: { scheduler_day: dayBucket },
    priority: 140,
    maxAttempts: 3,
    dedupeKey: `stripe-usage:${dayBucket}`
  });
  const retentionJob = await enqueueWorkerJob(admin, {
    kind: 'maintenance.retention_prune',
    payload: { scheduler_day: dayBucket, cutoff_days: 45, limit: 2500 },
    priority: 200,
    maxAttempts: 1,
    dedupeKey: `retention-prune:${dayBucket}`
  });

  let backfilledRuns = 0;
  if (parsed.data.include_agent_backfill) {
    const [{ data: queuedRuns, error: runsError }, { data: activeJobs, error: jobsError }] =
      await Promise.all([
        admin
          .from('agent_runs')
          .select('id,org_id,attempts')
          .eq('status', 'queued')
          .order('created_at', { ascending: true })
          .limit(parsed.data.limit_agent_backfill),
        admin
          .from('worker_jobs')
          .select('payload')
          .eq('kind', 'agent.run.execute')
          .in('status', ['queued', 'running', 'retryable'])
      ]);
    if (runsError) throw new Error(runsError.message);
    if (jobsError) throw new Error(jobsError.message);

    const activeRunIds = new Set(
      (activeJobs ?? [])
        .map((row) => runIdFromPayload((row as Record<string, unknown>).payload))
        .filter((value): value is string => value !== null)
    );

    for (const run of (queuedRuns ?? []) as unknown as AgentRunBackfillRow[]) {
      if (activeRunIds.has(run.id)) continue;
      await enqueueWorkerJob(admin, {
        kind: 'agent.run.execute',
        orgId: run.org_id,
        payload: { run_id: run.id },
        priority: 220,
        maxAttempts: 3,
        dedupeKey: `agent-run:${run.id}:attempt:${Math.max(1, Number(run.attempts ?? 0) + 1)}`
      });
      backfilledRuns += 1;
    }
  }

  let dispatchedWorkflows = 0;
  if (parsed.data.include_workflows) {
    const bucketIso = minuteBucketUtcIso(now);
    const due = await findDueCronWorkflows(admin, now);
    const limited = due.slice(0, parsed.data.limit_workflow_dispatch);
    for (const wf of limited) {
      await dispatchWorkflow(
        admin,
        wf,
        {
          trigger: 'cron',
          scheduled_at: bucketIso,
          scheduler_day: dayBucket
        },
        { dedupeKey: `cron:${bucketIso}` }
      );
      dispatchedWorkflows += 1;
    }
  }

  logEvent('info', 'internal_scheduler_tick', {
    request_id: auth.requestId,
    include_agent_backfill: parsed.data.include_agent_backfill,
    backfilled_runs: backfilledRuns,
    include_workflows: parsed.data.include_workflows,
    dispatched_workflows: dispatchedWorkflows,
    recovered_worker_jobs_retryable: workerLeaseRecovery.retryable,
    recovered_worker_jobs_dead_letter: workerLeaseRecovery.dead_letter,
    recovered_run_assignments: assignmentLeaseRecovery.requeued,
    usage_job_id: usageJob.id,
    dunning_job_id: dunningJob.id,
    abuse_job_id: abuseJob.id,
    stripe_usage_job_id: stripeUsageJob.id,
    retention_job_id: retentionJob.id
  });

  return Response.json(
    {
      ok: true,
      scheduler_day: dayBucket,
      recurring_jobs: {
        usage_overage_alerts: usageJob.id,
        billing_dunning_scan: dunningJob.id,
        abuse_scan: abuseJob.id,
        stripe_usage_report: stripeUsageJob.id,
        maintenance_retention_prune: retentionJob.id
      },
      lease_recovery: {
        worker_jobs: workerLeaseRecovery,
        run_assignments: assignmentLeaseRecovery
      },
      dispatched_workflows: dispatchedWorkflows,
      backfilled_runs: backfilledRuns
    },
    { headers: { 'x-request-id': auth.requestId } }
  );
}
