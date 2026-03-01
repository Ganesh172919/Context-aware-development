export const runtime = 'nodejs';

import { handleApiV3 } from '@/lib/api/v3Handler';
import { writeAuditEvent } from '@/lib/api/audit';
import { enqueueWorkerJob } from '@/lib/jobs/queue';
import { logEvent } from '@/lib/obs/logger';

function auditActorFromAuth(auth: {
  authSource: 'api_key' | 'session';
  apiKeyId: string;
  userId?: string;
}): { type: 'api_key' | 'user'; id: string } {
  if (auth.authSource === 'session' && auth.userId) return { type: 'user', id: auth.userId };
  return { type: 'api_key', id: auth.apiKeyId };
}

export async function POST(
  request: Request,
  context: { params: Promise<{ runId: string }> }
): Promise<Response> {
  const { runId } = await context.params;

  return await handleApiV3(
    request,
    {
      endpoint: 'v3.agent_runs.retry',
      allowSessionAuth: true
    },
    async (ctx) => {
      const nowIso = ctx.now.toISOString();

      const { data: run, error: runError } = await ctx.admin
        .from('agent_runs')
        .select('id,org_id,project_id,status,attempts')
        .eq('id', runId)
        .eq('org_id', ctx.auth.orgId)
        .maybeSingle();
      if (runError) throw new Error(runError.message);
      if (!run) return Response.json({ error: 'Run not found' }, { status: 404 });

      const status = String((run as any).status ?? '');
      if (['queued', 'running', 'awaiting_runner'].includes(status)) {
        return Response.json(
          { error: `Run is already ${status}` },
          { status: 409 }
        );
      }

      const attempts = Math.max(0, Number((run as any).attempts ?? 0));
      const nextAttempt = Math.max(1, attempts + 1);

      // Reset tasks so the next attempt can run cleanly.
      await ctx.admin
        .from('agent_run_tasks')
        .update({
          status: 'queued',
          output: null,
          started_at: null,
          completed_at: null,
          updated_at: nowIso
        })
        .eq('run_id', runId);

      // Cancel any in-flight assignments (best-effort).
      await ctx.admin
        .from('run_assignments')
        .update({
          status: 'canceled',
          completed_at: nowIso,
          updated_at: nowIso,
          last_error: 'retry_requested'
        })
        .eq('run_id', runId)
        .eq('org_id', ctx.auth.orgId)
        .in('status', ['queued', 'claimed']);

      await ctx.admin
        .from('agent_runs')
        .update({
          status: 'queued',
          completed_at: null,
          updated_at: nowIso,
          error: null,
          result: null
        })
        .eq('id', runId)
        .eq('org_id', ctx.auth.orgId);

      const job = await enqueueWorkerJob(ctx.admin, {
        kind: 'agent.run.execute',
        orgId: ctx.auth.orgId,
        payload: { run_id: runId },
        priority: 220,
        maxAttempts: 3,
        dedupeKey: `agent-run:${runId}:attempt:${nextAttempt}`
      });

      await writeAuditEvent(ctx.admin, {
        orgId: ctx.auth.orgId,
        actor: auditActorFromAuth(ctx.auth),
        action: 'agent_run.retry',
        target: { type: 'agent_run', id: runId },
        ip: ctx.ip,
        userAgent: ctx.userAgent,
        requestId: ctx.requestId,
        details: {
          prior_attempts: attempts,
          next_attempt: nextAttempt,
          worker_job_id: job.id
        }
      });

      logEvent('info', 'agent_run_retry_queued', {
        request_id: ctx.requestId,
        org_id: ctx.auth.orgId,
        run_id: runId,
        next_attempt: nextAttempt,
        worker_job_id: job.id
      });

      return Response.json({
        ok: true,
        run_id: runId,
        status: 'queued',
        next_attempt: nextAttempt,
        worker_job_id: job.id
      });
    }
  );
}

