import { z } from 'zod';
import { IsoDateTimeSchema, JsonRecordSchema, UuidSchema } from '../common.js';
import { UsageDimensionsSchema } from '../shared/usage.js';

export const RunnerStatusSchema = z.enum(['active', 'inactive', 'deprecated']);
export type RunnerStatus = z.infer<typeof RunnerStatusSchema>;

export const RunnerRegisterRequestSchema = z
  .object({
    name: z.string().min(2).max(120).optional(),
    project_id: UuidSchema.optional(),
    capabilities: JsonRecordSchema.optional()
  })
  .strict();

export type RunnerRegisterRequest = z.infer<typeof RunnerRegisterRequestSchema>;

export const RunnerRowSchema = z
  .object({
    id: UuidSchema,
    org_id: UuidSchema,
    project_id: UuidSchema.nullable(),
    name: z.string().min(1),
    status: z.string().min(1),
    capabilities: JsonRecordSchema,
    last_heartbeat_at: IsoDateTimeSchema.nullable(),
    created_at: IsoDateTimeSchema,
    updated_at: IsoDateTimeSchema
  })
  .strict();

export type RunnerRow = z.infer<typeof RunnerRowSchema>;

export const RunnerRegisterResponseSchema = z
  .object({
    runner: RunnerRowSchema,
    runner_token: z
      .object({
        token: z.string().min(16),
        prefix: z.string().min(4)
      })
      .strict()
  })
  .strict();

export type RunnerRegisterResponse = z.infer<typeof RunnerRegisterResponseSchema>;

export const RunnerHeartbeatRequestSchema = z
  .object({
    status: z.enum(['active', 'inactive']).optional(),
    metadata: JsonRecordSchema.optional()
  })
  .strict();

export type RunnerHeartbeatRequest = z.infer<typeof RunnerHeartbeatRequestSchema>;

export const RunnerHeartbeatResponseSchema = z
  .object({
    ok: z.boolean(),
    runner_id: UuidSchema,
    org_id: UuidSchema,
    project_id: UuidSchema.nullable(),
    server_time: IsoDateTimeSchema
  })
  .strict();

export type RunnerHeartbeatResponse = z.infer<typeof RunnerHeartbeatResponseSchema>;

export const RunnerClaimRequestSchema = z
  .object({
    limit: z.number().int().min(1).max(25).default(5)
  })
  .strict();

export type RunnerClaimRequest = z.infer<typeof RunnerClaimRequestSchema>;

export const RunAssignmentRowSchema = z
  .object({
    id: z.number().int().min(1),
    org_id: UuidSchema,
    project_id: UuidSchema,
    run_id: UuidSchema,
    runner_id: UuidSchema.nullable(),
    status: z.string().min(1),
    attempt: z.number().int().min(1),
    payload: JsonRecordSchema,
    assigned_at: IsoDateTimeSchema,
    claimed_at: IsoDateTimeSchema.nullable(),
    completed_at: IsoDateTimeSchema.nullable(),
    last_error: z.string().nullable(),
    created_at: IsoDateTimeSchema,
    updated_at: IsoDateTimeSchema
  })
  .strict();

export type RunAssignmentRow = z.infer<typeof RunAssignmentRowSchema>;

export const RunnerClaimResponseSchema = z
  .object({
    ok: z.boolean(),
    runner_id: UuidSchema,
    claimed: z.array(RunAssignmentRowSchema)
  })
  .strict();

export type RunnerClaimResponse = z.infer<typeof RunnerClaimResponseSchema>;

export const RunnerProgressRequestSchema = z
  .object({
    run_id: UuidSchema,
    attempt: z.number().int().min(1).max(50).default(1),
    phase: z.string().min(1).max(100),
    pct: z.number().int().min(0).max(100),
    message: z.string().max(4000).default('')
  })
  .strict();

export type RunnerProgressRequest = z.infer<typeof RunnerProgressRequestSchema>;

export const RunnerProgressResponseSchema = z
  .object({
    ok: z.boolean(),
    run_id: UuidSchema,
    phase: z.string().min(1),
    pct: z.number().int().min(0).max(100)
  })
  .strict();

export type RunnerProgressResponse = z.infer<typeof RunnerProgressResponseSchema>;

export const RunnerReportRequestSchema = z
  .object({
    assignment_id: z.number().int().min(1),
    run_id: UuidSchema,
    attempt: z.number().int().min(1).max(20).default(1),
    status: z.enum(['completed', 'failed']),
    local_run_id: UuidSchema.optional(),
    error: z.string().max(8000).optional(),
    result: JsonRecordSchema.optional(),
    patch_diff: z.string().max(2_000_000).optional(),
    evidence: JsonRecordSchema.optional(),
    usage: UsageDimensionsSchema.optional(),
    applied_to_project: z.boolean().optional(),
    apply_error: z.string().max(8000).optional()
  })
  .strict();

export type RunnerReportRequest = z.infer<typeof RunnerReportRequestSchema>;

export const RunnerReportResponseSchema = z
  .object({
    ok: z.boolean(),
    run_id: UuidSchema,
    status: z.enum(['completed', 'failed'])
  })
  .strict();

export type RunnerReportResponse = z.infer<typeof RunnerReportResponseSchema>;

