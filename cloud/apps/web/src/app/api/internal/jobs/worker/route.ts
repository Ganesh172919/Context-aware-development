export const runtime = 'nodejs';

import { z } from 'zod';
import { requireInternalApiAuth } from '@/lib/api/internalAuth';
import {
  claimWorkerJobs,
  markWorkerJobCompleted,
  markWorkerJobDeadLetter,
  markWorkerJobRetryable,
  type WorkerJob
} from '@/lib/jobs/queue';
import { processAgentRunExecutionJob } from '@/lib/jobs/processors/agentRuns';
import { processWorkflowDispatchJob } from '@/lib/jobs/processors/workflow';
import { processAbuseScanJob } from '@/lib/jobs/processors/abuse';
import { processUsageOverageAlertsJob } from '@/lib/jobs/processors/usageAlerts';
import { processBillingDunningScanJob } from '@/lib/jobs/processors/billingDunning';
import { processStripeUsageReportJob } from '@/lib/jobs/processors/stripeUsageReport';
import { processRetentionPruneJob } from '@/lib/jobs/processors/retentionPrune';
import { logEvent } from '@/lib/obs/logger';
import { createAdminClient } from '@/lib/supabase/admin';

const BodySchema = z
  .object({
    worker_id: z.string().min(3).max(120).optional(),
    limit: z.number().int().min(1).max(100).default(20),
    kinds: z
      .array(
        z.enum([
          'agent.run.execute',
          'workflow.dispatch',
          'abuse.scan',
          'usage.overage_alerts',
          'billing.dunning_scan',
          'billing.stripe_usage_report',
          'maintenance.retention_prune'
        ])
      )
      .optional()
  })
  .strict();

async function processJob(options: {
  job: WorkerJob;
  admin: ReturnType<typeof createAdminClient>;
}): Promise<Record<string, unknown>> {
  if (options.job.kind === 'agent.run.execute') {
    const result = await processAgentRunExecutionJob(options.admin, options.job);
    return result as unknown as Record<string, unknown>;
  }
  if (options.job.kind === 'workflow.dispatch') {
    const result = await processWorkflowDispatchJob(options.admin, options.job);
    return result as unknown as Record<string, unknown>;
  }
  if (options.job.kind === 'abuse.scan') {
    const result = await processAbuseScanJob(options.admin, options.job);
    return result as unknown as Record<string, unknown>;
  }
  if (options.job.kind === 'usage.overage_alerts') {
    const summary = await processUsageOverageAlertsJob(options.admin, new Date());
    return summary as unknown as Record<string, unknown>;
  }
  if (options.job.kind === 'billing.dunning_scan') {
    const summary = await processBillingDunningScanJob(options.admin, new Date());
    return summary as unknown as Record<string, unknown>;
  }
  if (options.job.kind === 'billing.stripe_usage_report') {
    const summary = await processStripeUsageReportJob(options.admin, options.job);
    return summary as unknown as Record<string, unknown>;
  }
  if (options.job.kind === 'maintenance.retention_prune') {
    const summary = await processRetentionPruneJob(options.admin, options.job);
    return summary as unknown as Record<string, unknown>;
  }
  throw new Error(`Unsupported job kind: ${String(options.job.kind)}`);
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
  const workerId = parsed.data.worker_id ?? 'cloud-worker';
  const claimed = await claimWorkerJobs(admin, {
    workerId,
    limit: parsed.data.limit,
    kinds: parsed.data.kinds
  });

  const completed: Array<Record<string, unknown>> = [];
  const retried: Array<Record<string, unknown>> = [];
  const deadLettered: Array<Record<string, unknown>> = [];

  for (const job of claimed) {
    try {
      const summary = await processJob({
        admin,
        job
      });
      await markWorkerJobCompleted(admin, job.id);
      completed.push({
        id: job.id,
        kind: job.kind,
        summary
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Unknown worker job error';
      if (job.attempts >= job.max_attempts) {
        await markWorkerJobDeadLetter(admin, {
          jobId: job.id,
          reason
        });
        deadLettered.push({
          id: job.id,
          kind: job.kind,
          attempts: job.attempts,
          max_attempts: job.max_attempts,
          error: reason
        });
        continue;
      }

      await markWorkerJobRetryable(admin, {
        jobId: job.id,
        attempt: job.attempts,
        reason
      });
      retried.push({
        id: job.id,
        kind: job.kind,
        attempts: job.attempts,
        max_attempts: job.max_attempts,
        error: reason
      });
    }
  }

  logEvent('info', 'internal_worker_tick', {
    request_id: auth.requestId,
    worker_id: workerId,
    claimed: claimed.length,
    completed: completed.length,
    retried: retried.length,
    dead_lettered: deadLettered.length
  });

  return Response.json(
    {
      ok: true,
      worker_id: workerId,
      claimed: claimed.length,
      completed,
      retried,
      dead_lettered: deadLettered
    },
    { headers: { 'x-request-id': auth.requestId } }
  );
}
