import { z } from 'zod';
import { IsoDateTimeSchema, JsonRecordSchema, UuidSchema } from '../common.js';
import { UsageLedgerIncrementSchema } from '../shared/usage.js';

export const UsageEventIngestRequestSchema = z
  .object({
    project_id: UuidSchema.optional(),
    endpoint: z.string().min(1).max(200),
    idempotency_key: z.string().trim().min(1).max(160).optional(),
    status_code: z.number().int().min(100).max(599).default(200),
    request_count: z.number().int().min(1).max(10_000).default(1),
    input_tokens: z.number().int().min(0).max(100_000_000).default(0),
    output_tokens: z.number().int().min(0).max(100_000_000).default(0),
    compute_millis: z.number().int().min(0).max(86_400_000).default(0),
    storage_bytes: z.number().int().min(0).max(1_000_000_000_000).default(0),
    plugin_executions: z.number().int().min(0).max(100_000).default(0),
    metadata: JsonRecordSchema.optional(),
    occurred_at: IsoDateTimeSchema.optional()
  })
  .strict();

export type UsageEventIngestRequest = z.infer<typeof UsageEventIngestRequestSchema>;

export const UsageEventRowSchema = z
  .object({
    id: z.number().int().min(1),
    project_id: UuidSchema.nullable(),
    endpoint: z.string().min(1).max(200),
    status_code: z.number().int().min(100).max(599),
    request_count: z.number().int().min(0),
    input_tokens: z.number().int().min(0),
    output_tokens: z.number().int().min(0),
    compute_millis: z.number().int().min(0),
    storage_bytes: z.number().int().min(0),
    plugin_executions: z.number().int().min(0),
    metadata: JsonRecordSchema,
    occurred_at: IsoDateTimeSchema,
    created_at: IsoDateTimeSchema,
    idempotency_key: z.string().nullable()
  })
  .strict();

export type UsageEventRow = z.infer<typeof UsageEventRowSchema>;

export const UsageEventsListResponseSchema = z
  .object({
    events: z.array(UsageEventRowSchema)
  })
  .strict();

export type UsageEventsListResponse = z.infer<typeof UsageEventsListResponseSchema>;

export const UsageEventIngestResponseSchema = z
  .object({
    ok: z.boolean(),
    id: z.number().int().min(1),
    occurred_at: IsoDateTimeSchema,
    billing_increments: z.array(UsageLedgerIncrementSchema),
    idempotent: z.boolean()
  })
  .strict();

export type UsageEventIngestResponse = z.infer<typeof UsageEventIngestResponseSchema>;

export const UsageEventsListQuerySchema = z
  .object({
    project_id: UuidSchema.optional(),
    from: IsoDateTimeSchema.optional(),
    to: IsoDateTimeSchema.optional(),
    limit: z.number().int().min(1).max(500).default(100)
  })
  .strict();

export type UsageEventsListQuery = z.infer<typeof UsageEventsListQuerySchema>;

