import type { SupabaseClient } from '@supabase/supabase-js';
import { writeAuditEvent } from '@/lib/api/audit';
import { resolveEntitlements } from '@/lib/api/entitlements';
import { monthBucketUtc } from '@/lib/api/usageCost';

const ALERT_THRESHOLDS = [70, 85, 100] as const;

type UsageCounterRow = {
  org_id: string;
  count: number;
};

export async function processUsageOverageAlertsJob(
  admin: SupabaseClient,
  now: Date
): Promise<{ scannedOrgs: number; createdAlerts: number }> {
  const monthBucket = monthBucketUtc(now);
  const { data, error } = await admin
    .from('api_monthly_counters')
    .select('org_id,count')
    .eq('month_bucket', monthBucket);
  if (error) throw new Error(error.message);

  const rows = (data ?? []) as unknown as UsageCounterRow[];
  let createdAlerts = 0;

  for (const row of rows) {
    const entitlements = await resolveEntitlements(admin, row.org_id);
    const limit = Math.max(1, entitlements.limits.apiMonthlyRequests);
    const usageCount = Math.max(0, Number(row.count ?? 0));
    const usagePct = (usageCount / limit) * 100;

    for (const threshold of ALERT_THRESHOLDS) {
      if (usagePct < threshold) continue;

      const eventKey = `${row.org_id}:${monthBucket}:${threshold}:in_app`;
      const insert = await admin.from('usage_alert_events').insert({
        event_key: eventKey,
        org_id: row.org_id,
        month_bucket: monthBucket,
        threshold_pct: threshold,
        usage_count: usageCount,
        quota_limit: limit,
        usage_pct: Number(usagePct.toFixed(2)),
        channel: 'in_app'
      });
      if (insert.error && insert.error.code === '23505') {
        continue;
      }
      if (insert.error) throw new Error(insert.error.message);
      createdAlerts += 1;

      await writeAuditEvent(admin, {
        orgId: row.org_id,
        actor: { type: 'user', id: 'system.worker' },
        action: 'usage.alert.threshold',
        target: { type: 'usage_alert_event', id: eventKey },
        details: {
          month_bucket: monthBucket,
          threshold_pct: threshold,
          usage_count: usageCount,
          quota_limit: limit,
          usage_pct: Number(usagePct.toFixed(2))
        }
      });
    }
  }

  return { scannedOrgs: rows.length, createdAlerts };
}
