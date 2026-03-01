import type { PlanName } from './entitlements';

export const BILLING_METRICS = [
  'requests',
  'input_tokens',
  'output_tokens',
  'compute_millis',
  'storage_bytes',
  'plugin_executions'
] as const;

export type BillingMetric = (typeof BILLING_METRICS)[number];

export type UsageEventV2Dimensions = {
  requestCount: number;
  inputTokens: number;
  outputTokens: number;
  computeMillis: number;
  storageBytes: number;
  pluginExecutions: number;
};

// Back-compat alias (older modules refer to this name).
export type UsageDimensions = UsageEventV2Dimensions;

export type UsageLedgerIncrement = {
  metric: BillingMetric;
  quantity: number;
  unitCostMicros: number;
  estimatedAmountCents: number;
};

export type UsagePricingProfile = Record<BillingMetric, number>;

const PLAN_PRICING_MICROS: Record<PlanName, UsagePricingProfile> = {
  free: {
    requests: 0,
    input_tokens: 0,
    output_tokens: 0,
    compute_millis: 0,
    storage_bytes: 0,
    plugin_executions: 0
  },
  pro: {
    requests: 50,
    input_tokens: 3,
    output_tokens: 7,
    compute_millis: 2,
    storage_bytes: 1,
    plugin_executions: 400
  },
  team: {
    requests: 45,
    input_tokens: 2,
    output_tokens: 6,
    compute_millis: 2,
    storage_bytes: 1,
    plugin_executions: 350
  },
  enterprise: {
    requests: 35,
    input_tokens: 2,
    output_tokens: 5,
    compute_millis: 1,
    storage_bytes: 1,
    plugin_executions: 250
  }
};

export function monthBucketUtc(now: Date): string {
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}-01`;
}

export function resolveUsagePricing(plan: PlanName): UsagePricingProfile {
  return PLAN_PRICING_MICROS[plan];
}

function asNonNegativeNumber(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  return value;
}

export function normalizeUsageDimensions(
  input: Partial<UsageEventV2Dimensions>
): UsageEventV2Dimensions {
  return {
    requestCount: asNonNegativeNumber(input.requestCount ?? 0),
    inputTokens: asNonNegativeNumber(input.inputTokens ?? 0),
    outputTokens: asNonNegativeNumber(input.outputTokens ?? 0),
    computeMillis: asNonNegativeNumber(input.computeMillis ?? 0),
    storageBytes: asNonNegativeNumber(input.storageBytes ?? 0),
    pluginExecutions: asNonNegativeNumber(input.pluginExecutions ?? 0)
  };
}

export function computeUsageLedgerIncrements(
  dimsInput: Partial<UsageEventV2Dimensions>,
  pricing: UsagePricingProfile
): UsageLedgerIncrement[] {
  const dims = normalizeUsageDimensions(dimsInput);

  const byMetric: Array<{ metric: BillingMetric; quantity: number }> = [
    { metric: 'requests', quantity: dims.requestCount },
    { metric: 'input_tokens', quantity: dims.inputTokens },
    { metric: 'output_tokens', quantity: dims.outputTokens },
    { metric: 'compute_millis', quantity: dims.computeMillis },
    { metric: 'storage_bytes', quantity: dims.storageBytes },
    { metric: 'plugin_executions', quantity: dims.pluginExecutions }
  ];

  return byMetric
    .filter((entry) => entry.quantity > 0)
    .map((entry) => {
      const unitCostMicros = pricing[entry.metric] ?? 0;
      const estimatedAmountCents = Math.floor((entry.quantity * unitCostMicros) / 1_000_000);
      return {
        metric: entry.metric,
        quantity: entry.quantity,
        unitCostMicros,
        estimatedAmountCents
      };
    });
}
