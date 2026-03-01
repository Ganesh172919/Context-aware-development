export const runtime = 'nodejs';

import { handleApiV3 } from '@/lib/api/v3Handler';
import { writeAuditEvent } from '@/lib/api/audit';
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
      endpoint: 'v3.agent_runs.cancel',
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
      const alreadyTerminal = ['completed', 'failed', 'canceled'].includes(status);
      if (alreadyTerminal) {
        return Response.json({
          ok: true,
          run_id: runId,
          status,
          idempotent: true
        });
      }

      await ctx.admin
        .from('agent_runs')
        .update({
          status: 'canceled',
          completed_at: nowIso,
          updated_at: nowIso,
          error: null
        })
        .eq('id', runId)
        .eq('org_id', ctx.auth.orgId)
        .in('status', ['queued', 'running', 'awaiting_runner']);

      await ctx.admin
        .from('agent_run_tasks')
        .update({
          status: 'skipped',
          output: { canceled: true },
          completed_at: nowIso,
          updated_at: nowIso
        })
        .eq('run_id', runId)
        .in('status', ['queued', 'running']);

      // Cancel any pending/claimed assignments so late runner reports are ignored.
      await ctx.admin
        .from('run_assignments')
        .update({
          status: 'canceled',
          completed_at: nowIso,
          updated_at: nowIso,
          last_error: 'canceled'
        })
        .eq('run_id', runId)
        .eq('org_id', ctx.auth.orgId)
        .in('status', ['queued', 'claimed']);

      // Best-effort: cancel queued worker jobs for this run.
      try {
        // Supabase client generics can explode on JSON-path filters; keep this best-effort and untyped.
        const adminAny = ctx.admin as any;
        await adminAny
          .from('worker_jobs')
          .update({
            status: 'canceled',
            completed_at: nowIso,
            updated_at: nowIso,
            last_error: 'canceled_by_user'
          })
          .eq('kind', 'agent.run.execute')
          .eq('status', 'queued')
          .eq('org_id', ctx.auth.orgId)
          .eq('payload->>run_id', runId);
      } catch {
        // ignore
      }

      await writeAuditEvent(ctx.admin, {
        orgId: ctx.auth.orgId,
        actor: auditActorFromAuth(ctx.auth),
        action: 'agent_run.cancel',
        target: { type: 'agent_run', id: runId },
        ip: ctx.ip,
        userAgent: ctx.userAgent,
        requestId: ctx.requestId,
        details: {
          attempts: Number((run as any).attempts ?? 0)
        }
      });

      logEvent('info', 'agent_run_canceled', {
        request_id: ctx.requestId,
        org_id: ctx.auth.orgId,
        run_id: runId
      });

      return Response.json({ ok: true, run_id: runId, status: 'canceled' });
    }
  );
}
