import { z } from 'zod';

export const UsageDimensionsSchema = z
  .object({
    requestCount: z.number().int().min(0).max(1_000_000).optional(),
    inputTokens: z.number().int().min(0).max(1_000_000_000).optional(),
    outputTokens: z.number().int().min(0).max(1_000_000_000).optional(),
    computeMillis: z.number().int().min(0).max(86_400_000).optional(),
    storageBytes: z.number().int().min(0).max(10_000_000_000_000).optional(),
    pluginExecutions: z.number().int().min(0).max(1_000_000).optional()
  })
  .strict();

export type UsageDimensions = z.infer<typeof UsageDimensionsSchema>;

export const UsageLedgerMetricSchema = z.enum([
  'requests',
  'input_tokens',
  'output_tokens',
  'compute_millis',
  'storage_bytes',
  'plugin_executions',
]);

export type UsageLedgerMetric = z.infer<typeof UsageLedgerMetricSchema>;

export const UsageLedgerIncrementSchema = z
  .object({
    metric: UsageLedgerMetricSchema,
    quantity: z.number().int().min(0),
    unitCostMicros: z.number().int().min(0),
    estimatedAmountCents: z.number().int()
  })
  .strict();

export type UsageLedgerIncrement = z.infer<typeof UsageLedgerIncrementSchema>;

