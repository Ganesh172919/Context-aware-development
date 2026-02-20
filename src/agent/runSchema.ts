import { z } from 'zod';

export const AgentRunStatusSchema = z.enum(['running', 'completed', 'failed', 'canceled']);
export type AgentRunStatus = z.infer<typeof AgentRunStatusSchema>;

export const AgentRunEvidenceStepSchema = z
  .object({
    kind: z.enum(['llm', 'command', 'file_write']),
    name: z.string().min(1),
    ok: z.boolean(),
    started_at: z.string().min(1),
    elapsed_ms: z.number().int().nonnegative(),
    details: z.record(z.string(), z.unknown()).optional()
  })
  .strict();

export type AgentRunEvidenceStep = z.infer<typeof AgentRunEvidenceStepSchema>;

export const AgentRunSummarySchema = z
  .object({
    schema_version: z.literal(1),
    id: z.string().uuid(),
    requirement: z.string().min(8).max(4000),
    status: AgentRunStatusSchema,
    created_at: z.string().min(1),
    updated_at: z.string().min(1),
    started_at: z.string().min(1).optional(),
    completed_at: z.string().min(1).optional(),
    branch: z.string().min(1).optional(),
    llm: z
      .object({
        provider: z.string().min(1),
        model: z.string().min(1),
        input_tokens: z.number().int().nonnegative().optional(),
        output_tokens: z.number().int().nonnegative().optional()
      })
      .optional(),
    changes: z
      .object({
        files: z.number().int().nonnegative(),
        bytes_written: z.number().int().nonnegative()
      })
      .optional(),
    validation: z
      .object({
        ok: z.boolean(),
        commands: z.array(z.string().min(1))
      })
      .optional(),
    error: z.string().min(1).optional()
  })
  .strict();

export type AgentRunSummary = z.infer<typeof AgentRunSummarySchema>;
