import { z } from 'zod';
import { IsoDateTimeSchema, JsonRecordSchema, UuidSchema } from '../common.js';

export const AgentRunStatusSchema = z.enum([
  'queued',
  'running',
  'awaiting_runner',
  'completed',
  'failed',
  'canceled'
]);

export type AgentRunStatus = z.infer<typeof AgentRunStatusSchema>;

export const AgentTaskPhaseSchema = z.enum([
  'analysis',
  'design',
  'implementation',
  'validation',
  'hardening'
]);
export type AgentTaskPhase = z.infer<typeof AgentTaskPhaseSchema>;

export const PlannedAgentTaskSchema = z
  .object({
    id: z.string().min(1),
    order: z.number().int().min(1),
    phase: AgentTaskPhaseSchema,
    title: z.string().min(1),
    details: JsonRecordSchema
  })
  .strict();

export type PlannedAgentTask = z.infer<typeof PlannedAgentTaskSchema>;

export const AgentRunSchema = z
  .object({
    id: UuidSchema,
    project_id: UuidSchema,
    requirement: z.string().min(1),
    status: AgentRunStatusSchema,
    model_provider: z.string().min(1),
    model_name: z.string().min(1),
    model_preference: z.string().min(1),
    created_at: IsoDateTimeSchema,
    updated_at: IsoDateTimeSchema,
    started_at: IsoDateTimeSchema.nullable().optional(),
    completed_at: IsoDateTimeSchema.nullable().optional(),
    error: z.string().nullable().optional()
  })
  .strict();

export type AgentRun = z.infer<typeof AgentRunSchema>;

export const AgentRunTaskRowSchema = z
  .object({
    id: UuidSchema,
    task_order: z.number().int().min(1),
    phase: z.string().min(1),
    title: z.string().min(1),
    details: JsonRecordSchema,
    status: z.string().min(1),
    output: JsonRecordSchema.nullable().optional(),
    created_at: IsoDateTimeSchema,
    updated_at: IsoDateTimeSchema,
    started_at: IsoDateTimeSchema.nullable().optional(),
    completed_at: IsoDateTimeSchema.nullable().optional()
  })
  .strict();

export type AgentRunTaskRow = z.infer<typeof AgentRunTaskRowSchema>;

export const CreateAgentRunRequestSchema = z
  .object({
    project_id: UuidSchema,
    requirement: z.string().min(8).max(4000),
    model_preference: z.enum(['balanced', 'quality', 'cost']).optional(),
    metadata: JsonRecordSchema.optional()
  })
  .strict();

export type CreateAgentRunRequest = z.infer<typeof CreateAgentRunRequestSchema>;

export const ListAgentRunsQuerySchema = z
  .object({
    project_id: UuidSchema.optional(),
    status: AgentRunStatusSchema.optional(),
    limit: z.number().int().min(1).max(100).default(25)
  })
  .strict();

export type ListAgentRunsQuery = z.infer<typeof ListAgentRunsQuerySchema>;

export const ListAgentRunsResponseSchema = z
  .object({
    runs: z.array(AgentRunSchema)
  })
  .strict();

export type ListAgentRunsResponse = z.infer<typeof ListAgentRunsResponseSchema>;

export const AgentRunPlanSummarySchema = z
  .object({
    family: z.enum(['setup', 'refactor', 'debugging', 'release', 'general']),
    risk_profile: z.enum(['low', 'medium', 'high']),
    task_count: z.number().int().min(0)
  })
  .strict();

export type AgentRunPlanSummary = z.infer<typeof AgentRunPlanSummarySchema>;

export const CreateAgentRunResponseSchema = z
  .object({
    run: AgentRunSchema.extend({
      plan_summary: AgentRunPlanSummarySchema
    }).strict(),
    tasks: z.array(PlannedAgentTaskSchema)
  })
  .strict();

export type CreateAgentRunResponse = z.infer<typeof CreateAgentRunResponseSchema>;

export const GetAgentRunResponseSchema = z
  .object({
    run: z
      .object({
        id: UuidSchema,
        org_id: UuidSchema,
        project_id: UuidSchema,
        requirement: z.string(),
        status: AgentRunStatusSchema.or(z.string()),
        model_provider: z.string(),
        model_name: z.string(),
        model_preference: z.string(),
        plan: JsonRecordSchema.nullable().optional(),
        result: z.unknown().nullable().optional(),
        error: z.string().nullable().optional(),
        attempts: z.number().int().min(0),
        created_at: IsoDateTimeSchema,
        updated_at: IsoDateTimeSchema,
        started_at: IsoDateTimeSchema.nullable().optional(),
        completed_at: IsoDateTimeSchema.nullable().optional()
      })
      .strict(),
    tasks: z.array(AgentRunTaskRowSchema)
  })
  .strict();

export type GetAgentRunResponse = z.infer<typeof GetAgentRunResponseSchema>;

