export const runtime = 'nodejs';

import { z } from 'zod';
import { monthBucketUtc } from '@/lib/api/usageCost';
import { handleApiV2 } from '@/lib/api/v2Handler';

const UsageBillingQuery = z
  .object({
    month: z.string().regex(/^\d{4}-\d{2}-01$/).optional(),
    months: z.number().int().min(1).max(24).default(6)
  })
  .strict();

function monthRange(month: string, months: number): { from: string; to: string } {
  const toDate = new Date(`${month}T00:00:00.000Z`);
  toDate.setUTCMonth(toDate.getUTCMonth() + 1);
  const fromDate = new Date(`${month}T00:00:00.000Z`);
  fromDate.setUTCMonth(fromDate.getUTCMonth() - (months - 1));
  return { from: fromDate.toISOString().slice(0, 10), to: toDate.toISOString().slice(0, 10) };
}

export async function GET(request: Request): Promise<Response> {
  return await handleApiV2(request, { endpoint: 'v2.billing.usage' }, async (ctx) => {
    const url = new URL(request.url);
    const parsed = UsageBillingQuery.safeParse({
      month: url.searchParams.get('month') ?? undefined,
      months: url.searchParams.get('months') ? Number(url.searchParams.get('months')) : undefined
    });
    if (!parsed.success) return Response.json({ error: 'Invalid query' }, { status: 400 });

    const month = parsed.data.month ?? monthBucketUtc(ctx.now);
    const range = monthRange(month, parsed.data.months);

    const { data: rows, error } = await ctx.admin
      .from('billing_usage_ledger')
      .select('month_bucket,metric,quantity,unit_cost_micros,amount_cents,updated_at')
      .eq('org_id', ctx.auth.orgId)
      .gte('month_bucket', range.from)
      .lt('month_bucket', range.to)
      .order('month_bucket', { ascending: false });
    if (error) throw new Error(error.message);

    const grouped = new Map<string, Array<Record<string, unknown>>>();
    for (const row of rows ?? []) {
      const key = String(row.month_bucket);
      const current = grouped.get(key) ?? [];
      current.push({
        metric: row.metric,
        quantity: Number(row.quantity ?? 0),
        unit_cost_micros: Number(row.unit_cost_micros ?? 0),
        amount_cents: Number(row.amount_cents ?? 0),
        updated_at: row.updated_at
      });
      grouped.set(key, current);
    }

    const months = [...grouped.entries()].map(([monthBucket, metrics]) => ({
      month_bucket: monthBucket,
      metrics,
      subtotal_cents: metrics.reduce(
        (sum, metric) => sum + Number(metric.amount_cents ?? 0),
        0
      )
    }));

    return Response.json({
      requested_month: month,
      window_months: parsed.data.months,
      months,
      total_cents: months.reduce((sum, monthItem) => sum + monthItem.subtotal_cents, 0)
    });
  });
}
