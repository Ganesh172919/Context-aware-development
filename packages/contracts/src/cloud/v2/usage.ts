import { z } from 'zod';
import { MonthBucketSchema, NonNegativeIntSchema } from '../common.js';

export const UsageTotalsSchema = z
  .object({
    requests: NonNegativeIntSchema,
    input_tokens: NonNegativeIntSchema,
    output_tokens: NonNegativeIntSchema,
    compute_millis: NonNegativeIntSchema,
    storage_bytes: NonNegativeIntSchema,
    plugin_executions: NonNegativeIntSchema
  })
  .strict();

export type UsageTotals = z.infer<typeof UsageTotalsSchema>;

export const UsageByMetricEntrySchema = z
  .object({
    quantity: NonNegativeIntSchema,
    unit_cost_micros: NonNegativeIntSchema,
    amount_cents: z.number().int()
  })
  .strict();

export type UsageByMetricEntry = z.infer<typeof UsageByMetricEntrySchema>;

export const UsageSummaryQuotaSchema = z
  .object({
    api_monthly_requests: NonNegativeIntSchema,
    token_input_monthly: NonNegativeIntSchema,
    token_output_monthly: NonNegativeIntSchema,
    agent_runs_monthly: NonNegativeIntSchema
  })
  .strict();

export type UsageSummaryQuota = z.infer<typeof UsageSummaryQuotaSchema>;

export const CloudUsageSummarySchema = z
  .object({
    month_bucket: MonthBucketSchema,
    totals: UsageTotalsSchema,
    monthly_api_requests: NonNegativeIntSchema,
    billed_amount_cents: z.number().int(),
    usage_by_metric: z.record(z.string(), UsageByMetricEntrySchema),
    quota: UsageSummaryQuotaSchema
  })
  .strict();

export type CloudUsageSummary = z.infer<typeof CloudUsageSummarySchema>;

