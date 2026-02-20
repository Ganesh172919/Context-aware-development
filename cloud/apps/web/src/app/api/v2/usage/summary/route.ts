export const runtime = 'nodejs';

import { z } from 'zod';
import { monthBucketUtc } from '@/lib/api/usageCost';
import { handleApiV2 } from '@/lib/api/v2Handler';

const UsageSummaryQuery = z
  .object({
    month: z
      .string()
      .regex(/^\d{4}-\d{2}-01$/)
      .optional()
  })
  .strict();

function monthWindow(monthBucket: string): { fromIso: string; toIso: string } {
  const from = new Date(`${monthBucket}T00:00:00.000Z`);
  const to = new Date(from);
  to.setUTCMonth(to.getUTCMonth() + 1);
  return { fromIso: from.toISOString(), toIso: to.toISOString() };
}

export async function GET(request: Request): Promise<Response> {
  return await handleApiV2(request, { endpoint: 'v2.usage.summary' }, async (ctx) => {
    const url = new URL(request.url);
    const parsed = UsageSummaryQuery.safeParse({
      month: url.searchParams.get('month') ?? undefined
    });
    if (!parsed.success) return Response.json({ error: 'Invalid query' }, { status: 400 });

    const month = parsed.data.month ?? monthBucketUtc(ctx.now);
    const window = monthWindow(month);

    const [monthlyCounter, usageRows, ledgerRows] = await Promise.all([
      ctx.admin
        .from('api_monthly_counters')
        .select('count')
        .eq('org_id', ctx.auth.orgId)
        .eq('month_bucket', month)
        .maybeSingle(),
      ctx.admin
        .from('usage_events_v2')
        .select(
          'request_count,input_tokens,output_tokens,compute_millis,storage_bytes,plugin_executions'
        )
        .eq('org_id', ctx.auth.orgId)
        .gte('occurred_at', window.fromIso)
        .lt('occurred_at', window.toIso)
        .limit(10000),
      ctx.admin
        .from('billing_usage_ledger')
        .select('metric,quantity,unit_cost_micros,amount_cents')
        .eq('org_id', ctx.auth.orgId)
        .eq('month_bucket', month)
    ]);

    if (monthlyCounter.error) throw new Error(monthlyCounter.error.message);
    if (usageRows.error) throw new Error(usageRows.error.message);
    if (ledgerRows.error) throw new Error(ledgerRows.error.message);

    const totals = {
      requests: 0,
      input_tokens: 0,
      output_tokens: 0,
      compute_millis: 0,
      storage_bytes: 0,
      plugin_executions: 0
    };
    for (const row of usageRows.data ?? []) {
      totals.requests += Number(row.request_count ?? 0);
      totals.input_tokens += Number(row.input_tokens ?? 0);
      totals.output_tokens += Number(row.output_tokens ?? 0);
      totals.compute_millis += Number(row.compute_millis ?? 0);
      totals.storage_bytes += Number(row.storage_bytes ?? 0);
      totals.plugin_executions += Number(row.plugin_executions ?? 0);
    }

    const usageByMetric = Object.fromEntries(
      (ledgerRows.data ?? []).map((row) => [
        String(row.metric),
        {
          quantity: Number(row.quantity ?? 0),
          unit_cost_micros: Number(row.unit_cost_micros ?? 0),
          amount_cents: Number(row.amount_cents ?? 0)
        }
      ])
    );

    const billedCents = (ledgerRows.data ?? []).reduce(
      (sum, row) => sum + Number(row.amount_cents ?? 0),
      0
    );

    return Response.json({
      month_bucket: month,
      totals,
      monthly_api_requests: Number(monthlyCounter.data?.count ?? 0),
      billed_amount_cents: billedCents,
      usage_by_metric: usageByMetric,
      quota: {
        api_monthly_requests: ctx.entitlements.limits.apiMonthlyRequests,
        token_input_monthly: ctx.entitlements.limits.tokenInputMonthly,
        token_output_monthly: ctx.entitlements.limits.tokenOutputMonthly,
        agent_runs_monthly: ctx.entitlements.limits.agentRunsMonthly
      }
    });
  });
}
