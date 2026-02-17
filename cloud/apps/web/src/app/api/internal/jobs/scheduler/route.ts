export const runtime = 'nodejs';

import { z } from 'zod';
import { requireInternalApiAuth } from '@/lib/api/internalAuth';
import { enqueueWorkerJob } from '@/lib/jobs/queue';
import { logEvent } from '@/lib/obs/logger';
import { createAdminClient } from '@/lib/supabase/admin';

const BodySchema = z
  .object({
    include_agent_backfill: z.boolean().default(true),
    limit_agent_backfill: z.number().int().min(1).max(2000).default(500)
  })
  .strict();

type AgentRunBackfillRow = {
  id: string;
  org_id: string;
  attempts: number;
};

function dayBucketUtc(now: Date): string {
  return now.toISOString().slice(0, 10);
}

function runIdFromPayload(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const value = (payload as Record<string, unknown>).run_id;
  if (typeof value !== 'string' || value.trim().length === 0) return null;
  return value.trim();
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

  logEvent('info', 'internal_scheduler_tick', {
    request_id: auth.requestId,
    include_agent_backfill: parsed.data.include_agent_backfill,
    backfilled_runs: backfilledRuns,
    usage_job_id: usageJob.id,
    dunning_job_id: dunningJob.id
  });

  return Response.json(
    {
      ok: true,
      scheduler_day: dayBucket,
      recurring_jobs: {
        usage_overage_alerts: usageJob.id,
        billing_dunning_scan: dunningJob.id
      },
      backfilled_runs: backfilledRuns
    },
    { headers: { 'x-request-id': auth.requestId } }
  );
}
