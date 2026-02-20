export const runtime = 'nodejs';

import { monthBucketUtc } from '@/lib/api/usageCost';
import { handleApiV2 } from '@/lib/api/v2Handler';

export async function GET(request: Request): Promise<Response> {
  return await handleApiV2(request, { endpoint: 'v2.billing.subscription' }, async (ctx) => {
    const [{ data: billing, error: billingError }, { data: ledger, error: ledgerError }] =
      await Promise.all([
        ctx.admin
          .from('billing_customers')
          .select(
            'plan,status,current_period_end,stripe_customer_id,stripe_subscription_id,updated_at'
          )
          .eq('org_id', ctx.auth.orgId)
          .maybeSingle(),
        ctx.admin
          .from('billing_usage_ledger')
          .select('metric,quantity,unit_cost_micros,amount_cents')
          .eq('org_id', ctx.auth.orgId)
          .eq('month_bucket', monthBucketUtc(ctx.now))
      ]);

    if (billingError) throw new Error(billingError.message);
    if (ledgerError) throw new Error(ledgerError.message);

    const usageCents = (ledger ?? []).reduce((sum, row) => sum + Number(row.amount_cents ?? 0), 0);

    return Response.json({
      subscription: billing ?? {
        plan: 'free',
        status: 'inactive',
        current_period_end: null,
        stripe_customer_id: null,
        stripe_subscription_id: null,
        updated_at: null
      },
      entitlements: ctx.entitlements,
      month_bucket: monthBucketUtc(ctx.now),
      metered_usage_cents: usageCents
    });
  });
}
