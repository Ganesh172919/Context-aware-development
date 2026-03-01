export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import type { SupabaseClient } from '@supabase/supabase-js';
import { handleApiV1 } from '@/lib/api/v1Handler';
import type { ApiV1AuthedContext } from '@/lib/api/v1Handler';
import { getMetricsCollector } from '@/lib/obs/metricsCollector';

/**
 * GET /api/internal/admin?view=alerts|scheduler|sessions|status
 *
 * Protected by internal auth — requires admin session.
 */
export async function GET(request: Request): Promise<Response> {
  return await handleApiV1(
    request,
    { endpoint: 'internal.admin', allowSessionAuth: true },
    async (ctx) => {
      const url = new URL(request.url);
      const view = url.searchParams.get('view') ?? 'status';

      switch (view) {
        case 'alerts':
          return await handleAdminAlerts(ctx.admin, ctx.auth.orgId);
        case 'scheduler':
          return await handleAdminScheduler(ctx.admin, ctx.auth.orgId);
        case 'sessions':
          return await handleAdminSessions(ctx);
        default:
          return await handleAdminStatus(ctx);
      }
    },
  );
}

async function handleAdminAlerts(admin: SupabaseClient, orgId: string): Promise<Response> {
  const { data, error } = await admin
    .from('abuse_signals')
    .select('id,signal_type,severity,details,created_at')
    .eq('org_id', orgId)
    .eq('resolved', false)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) throw new Error(error.message);

  return Response.json({
    org_id: orgId,
    unresolved: data ?? [],
    total_unresolved: (data ?? []).length,
    timestamp: new Date().toISOString()
  });
}

async function handleAdminScheduler(admin: SupabaseClient, orgId: string): Promise<Response> {
  const [jobs, workflows] = await Promise.all([
    admin
      .from('worker_jobs')
      .select('id,kind,status,available_at,attempts,max_attempts,created_at')
      .eq('org_id', orgId)
      .order('id', { ascending: false })
      .limit(100),
    admin
      .from('workflow_definitions')
      .select('id,name,enabled,trigger_type,trigger_config,action_type,project_id,created_at')
      .eq('org_id', orgId)
      .order('id', { ascending: false })
      .limit(100)
  ]);

  if (jobs.error) throw new Error(jobs.error.message);
  if (workflows.error) throw new Error(workflows.error.message);

  const jobRows = (jobs.data ?? []) as Array<{ kind: string; status: string }>;
  const jobsByKind: Record<string, number> = {};
  const jobsByStatus: Record<string, number> = {};
  for (const row of jobRows) {
    jobsByKind[row.kind] = (jobsByKind[row.kind] ?? 0) + 1;
    jobsByStatus[row.status] = (jobsByStatus[row.status] ?? 0) + 1;
  }

  const workflowRows = (workflows.data ?? []) as Array<{ trigger_type: string; enabled: boolean }>;
  const cronEnabled = workflowRows.filter((wf) => wf.enabled && wf.trigger_type === 'cron').length;

  return Response.json({
    org_id: orgId,
    worker_jobs: {
      total_sampled: jobRows.length,
      by_kind: jobsByKind,
      by_status: jobsByStatus,
      sample: jobs.data ?? []
    },
    workflows: {
      total_sampled: workflowRows.length,
      cron_enabled: cronEnabled,
      sample: workflows.data ?? []
    },
    timestamp: new Date().toISOString()
  });
}

async function handleAdminSessions(ctx: ApiV1AuthedContext): Promise<Response> {
  return Response.json({
    auth_source: ctx.auth.authSource,
    api_key_id: ctx.auth.apiKeyId,
    user_id: ctx.auth.userId ?? null,
    timestamp: new Date().toISOString()
  });
}

async function handleAdminStatus(ctx: ApiV1AuthedContext): Promise<Response> {
  const mem = process.memoryUsage();
  const metrics = getMetricsCollector();

  let dbOk = false;
  let dbError: string | null = null;
  try {
    const { data, error } = await ctx.admin.from('orgs').select('id').eq('id', ctx.auth.orgId).maybeSingle();
    if (error) throw new Error(error.message);
    dbOk = Boolean(data);
  } catch (error) {
    dbError = error instanceof Error ? error.message : 'unknown';
  }

  const { count: queuedCount, error: queuedError } = await ctx.admin
    .from('worker_jobs')
    .select('id', { count: 'exact', head: true })
    .eq('org_id', ctx.auth.orgId)
    .eq('status', 'queued');
  if (queuedError) dbError = dbError ?? queuedError.message;

  return Response.json({
    org_id: ctx.auth.orgId,
    plan: ctx.entitlements.plan,
    db: { ok: dbOk, error: dbError },
    worker_jobs: { queued_count: queuedCount ?? null },
    uptime_seconds: Math.round(process.uptime()),
    memory: {
      rss_mb: Math.round(mem.rss / 1024 / 1024),
      heap_used_mb: Math.round(mem.heapUsed / 1024 / 1024)
    },
    metrics: metrics.toJSON(),
    timestamp: new Date().toISOString()
  });
}
