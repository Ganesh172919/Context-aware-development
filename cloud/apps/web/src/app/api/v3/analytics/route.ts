export const runtime = 'nodejs';

import { handleApiV1 } from '@/lib/api/v1Handler';

// ---------------------------------------------------------------------------
// GET /api/v3/analytics — Org usage analytics aggregates
// ---------------------------------------------------------------------------

export async function GET(request: Request): Promise<Response> {
  return handleApiV1(request, { endpoint: 'v3.analytics.org' }, async (ctx) => {
    const url = new URL(request.url);
    const days = Math.min(Math.max(Number(url.searchParams.get('days') ?? 30), 1), 365);
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

    // Usage summary
    const { data: usageData, error: usageError } = await ctx.admin
      .from('usage_events_v2')
      .select('endpoint,request_count,input_tokens,output_tokens,compute_millis,storage_bytes,plugin_executions')
      .eq('org_id', ctx.auth.orgId)
      .gte('occurred_at', cutoff);

    if (usageError) throw new Error(usageError.message);

    const rows = (usageData ?? []) as Array<{
      endpoint: string;
      request_count: number;
      input_tokens: number;
      output_tokens: number;
      compute_millis: number;
      storage_bytes: number;
      plugin_executions: number;
    }>;

    const totals = {
      requests: 0,
      inputTokens: 0,
      outputTokens: 0,
      computeMillis: 0,
      storageBytes: 0,
      pluginExecutions: 0
    };

    const byEndpoint: Record<string, { requests: number; tokens: number }> = {};

    for (const row of rows) {
      totals.requests += row.request_count;
      totals.inputTokens += row.input_tokens;
      totals.outputTokens += row.output_tokens;
      totals.computeMillis += row.compute_millis;
      totals.storageBytes += row.storage_bytes;
      totals.pluginExecutions += row.plugin_executions;

      if (!byEndpoint[row.endpoint]) {
        byEndpoint[row.endpoint] = { requests: 0, tokens: 0 };
      }
      const ep = byEndpoint[row.endpoint];
      if (ep) {
        ep.requests += row.request_count;
        ep.tokens += row.input_tokens + row.output_tokens;
      }
    }

    // Agent run summary
    const { data: runData, error: runError } = await ctx.admin
      .from('agent_runs')
      .select('status')
      .eq('org_id', ctx.auth.orgId)
      .gte('created_at', cutoff);

    if (runError) throw new Error(runError.message);

    const runsByStatus: Record<string, number> = {};
    for (const row of runData ?? []) {
      const status = String((row as { status?: unknown }).status ?? 'unknown');
      runsByStatus[status] = (runsByStatus[status] ?? 0) + 1;
    }

    // Project count
    const { count: projectCount } = await ctx.admin
      .from('projects')
      .select('id', { count: 'exact', head: true })
      .eq('org_id', ctx.auth.orgId);

    return Response.json({
      period: { days, from: cutoff },
      usage: totals,
      usageByEndpoint: byEndpoint,
      agentRuns: {
        total: Object.values(runsByStatus).reduce((a, b) => a + b, 0),
        byStatus: runsByStatus
      },
      projects: { total: projectCount ?? 0 },
      plan: ctx.entitlements.plan
    });
  });
}
