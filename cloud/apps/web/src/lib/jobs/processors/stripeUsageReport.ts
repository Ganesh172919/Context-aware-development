import Stripe from 'stripe';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { WorkerJob } from '@/lib/jobs/queue';
import { BILLING_METRICS, monthBucketUtc, type BillingMetric } from '@/lib/api/usageCost';
import { logEvent } from '@/lib/obs/logger';

type BillingCustomerRow = {
  org_id: string;
  stripe_subscription_id: string | null;
  stripe_customer_id: string | null;
  status: string | null;
  plan: string | null;
};

type LedgerRow = {
  metric: string;
  quantity: number;
};

type UsageReportRow = {
  reported_quantity: number;
};

function stripeClient(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error('Missing STRIPE_SECRET_KEY');
  return new Stripe(key);
}

const METRIC_PRICE_ENV: Record<BillingMetric, string> = {
  requests: 'STRIPE_METERED_REQUESTS_PRICE_ID',
  input_tokens: 'STRIPE_METERED_INPUT_TOKENS_PRICE_ID',
  output_tokens: 'STRIPE_METERED_OUTPUT_TOKENS_PRICE_ID',
  compute_millis: 'STRIPE_METERED_COMPUTE_MILLIS_PRICE_ID',
  storage_bytes: 'STRIPE_METERED_STORAGE_BYTES_PRICE_ID',
  plugin_executions: 'STRIPE_METERED_PLUGIN_EXECUTIONS_PRICE_ID'
};

function configuredMetrics(): Array<{ metric: BillingMetric; priceId: string }> {
  const configured: Array<{ metric: BillingMetric; priceId: string }> = [];
  for (const metric of BILLING_METRICS) {
    const envKey = METRIC_PRICE_ENV[metric];
    const priceId = (envKey ? process.env[envKey] : undefined) ?? '';
    if (!priceId.trim()) continue;
    configured.push({ metric, priceId: priceId.trim() });
  }
  return configured;
}

function toSafeInt(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.max(0, Math.floor(value));
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return Math.max(0, Math.floor(parsed));
  }
  return 0;
}

function subscriptionItemIdByPrice(
  subscription: Stripe.Subscription
): Record<string, string> {
  const map: Record<string, string> = {};
  for (const item of subscription.items.data) {
    const priceId =
      typeof item.price === 'string'
        ? item.price
        : (item.price as Stripe.Price | null)?.id;
    if (!priceId) continue;
    map[priceId] = item.id;
  }
  return map;
}

export async function processStripeUsageReportJob(
  admin: SupabaseClient,
  job: WorkerJob
): Promise<{
  enabled: boolean;
  month_bucket: string;
  scanned_orgs: number;
  reported_records: number;
  skipped_records: number;
}> {
  const metrics = configuredMetrics();
  if (metrics.length === 0) {
    return {
      enabled: false,
      month_bucket: monthBucketUtc(new Date()),
      scanned_orgs: 0,
      reported_records: 0,
      skipped_records: 0
    };
  }

  const payload = (job.payload ?? {}) as Record<string, unknown>;
  const targetOrgId = typeof payload.org_id === 'string' ? payload.org_id.trim() : '';
  const limitOrgs = Math.max(1, Math.min(500, toSafeInt(payload.limit_orgs ?? 200)));

  const now = new Date();
  const nowIso = now.toISOString();
  const monthBucket = monthBucketUtc(now);

  const billingQuery = admin
    .from('billing_customers')
    .select('org_id,stripe_subscription_id,stripe_customer_id,status,plan')
    .eq('status', 'active')
    .not('stripe_subscription_id', 'is', null)
    .order('org_id', { ascending: true })
    .limit(limitOrgs);

  const { data: billingRows, error: billingError } = targetOrgId
    ? await billingQuery.eq('org_id', targetOrgId)
    : await billingQuery;
  if (billingError) throw new Error(billingError.message);

  const stripe = stripeClient();
  let reported = 0;
  let skipped = 0;

  for (const row of (billingRows ?? []) as unknown as BillingCustomerRow[]) {
    const orgId = String(row.org_id ?? '').trim();
    const subscriptionId = row.stripe_subscription_id ? String(row.stripe_subscription_id) : '';
    if (!orgId || !subscriptionId) continue;

    const subscription = await stripe.subscriptions.retrieve(subscriptionId, {
      expand: ['items.data.price']
    });
    const itemByPrice = subscriptionItemIdByPrice(subscription);

    const { data: ledger, error: ledgerError } = await admin
      .from('billing_usage_ledger')
      .select('metric,quantity')
      .eq('org_id', orgId)
      .eq('month_bucket', monthBucket)
      .in(
        'metric',
        metrics.map((m) => m.metric)
      );
    if (ledgerError) throw new Error(ledgerError.message);

    const quantities: Record<string, number> = {};
    for (const item of (ledger ?? []) as unknown as LedgerRow[]) {
      quantities[String(item.metric)] = toSafeInt(item.quantity);
    }

    for (const metricConfig of metrics) {
      const metric = metricConfig.metric;
      const current = quantities[metric] ?? 0;
      if (current <= 0) {
        skipped += 1;
        continue;
      }

      const subscriptionItemId = itemByPrice[metricConfig.priceId];
      if (!subscriptionItemId) {
        skipped += 1;
        continue;
      }

      const { data: prior, error: priorError } = await admin
        .from('stripe_usage_reports')
        .select('reported_quantity')
        .eq('org_id', orgId)
        .eq('month_bucket', monthBucket)
        .eq('metric', metric)
        .eq('stripe_subscription_item_id', subscriptionItemId)
        .maybeSingle();
      if (priorError) throw new Error(priorError.message);

      const alreadyReported = toSafeInt((prior as UsageReportRow | null)?.reported_quantity);
      if (current <= alreadyReported) {
        skipped += 1;
        continue;
      }

      const delta = current - alreadyReported;
      const timestamp = Math.floor(now.getTime() / 1000);
      const idempotencyKey = `ctxos:usage:${orgId}:${monthBucket}:${metric}:${alreadyReported}->${current}`;

      const record = await stripe.subscriptionItems.createUsageRecord(
        subscriptionItemId,
        { quantity: delta, timestamp, action: 'increment' },
        { idempotencyKey }
      );

      const { error: upsertError } = await admin.from('stripe_usage_reports').upsert(
        {
          org_id: orgId,
          month_bucket: monthBucket,
          metric,
          stripe_subscription_id: subscriptionId,
          stripe_subscription_item_id: subscriptionItemId,
          reported_quantity: current,
          last_usage_record_id: record.id,
          reported_at: nowIso,
          updated_at: nowIso
        },
        { onConflict: 'org_id,month_bucket,metric,stripe_subscription_item_id' }
      );
      if (upsertError) throw new Error(upsertError.message);

      reported += 1;
    }
  }

  logEvent('info', 'stripe_usage_report_complete', {
    job_id: job.id,
    month_bucket: monthBucket,
    scanned_orgs: (billingRows ?? []).length,
    reported_records: reported,
    skipped_records: skipped
  });

  return {
    enabled: true,
    month_bucket: monthBucket,
    scanned_orgs: (billingRows ?? []).length,
    reported_records: reported,
    skipped_records: skipped
  };
}

