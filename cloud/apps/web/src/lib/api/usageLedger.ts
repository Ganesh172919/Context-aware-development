import type { SupabaseClient } from '@supabase/supabase-js';
import type { UsageLedgerIncrement } from './usageCost';

export async function applyUsageLedgerIncrements(
  admin: SupabaseClient,
  options: {
    orgId: string;
    monthBucket: string;
    increments: UsageLedgerIncrement[];
  }
): Promise<void> {
  for (const increment of options.increments) {
    const { error } = await admin.rpc('increment_billing_usage_ledger', {
      p_org_id: options.orgId,
      p_month_bucket: options.monthBucket,
      p_metric: increment.metric,
      p_quantity: increment.quantity,
      p_unit_cost_micros: increment.unitCostMicros
    });
    if (error) throw new Error(error.message);
  }
}
