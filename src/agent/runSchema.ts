import { z } from 'zod';

export const AgentRunStatusSchema = z.enum([
  'queued',
  'running',
  'completed',
  'failed',
  'canceled',
  'stale'
]);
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

const AgentRunTokenBudgetSchema = z
  .object({
    budget_tokens: z.number().int().positive().optional(),
    budget_usd: z.number().nonnegative().optional(),
    max_context_units: z.number().int().positive().optional(),
    budget_chars: z.number().int().positive(),
    chars_per_token: z.number().positive()
  })
  .strict();

const AgentRunTokenUsageSchema = z
  .object({
    system_tokens: z.number().int().nonnegative(),
    requirement_tokens: z.number().int().nonnegative(),
    context_tokens: z.number().int().nonnegative(),
    planning_tokens: z.number().int().nonnegative(),
    validation_tokens: z.number().int().nonnegative(),
    generation_input_tokens: z.number().int().nonnegative(),
    generation_output_tokens: z.number().int().nonnegative(),
    generation_total_tokens: z.number().int().nonnegative(),
    estimated_input_tokens: z.number().int().nonnegative(),
    estimated_output_tokens: z.number().int().nonnegative(),
    estimated_total_tokens: z.number().int().nonnegative(),
    actual_input_tokens: z.number().int().nonnegative().optional(),
    actual_output_tokens: z.number().int().nonnegative().optional(),
    actual_total_tokens: z.number().int().nonnegative().optional()
  })
  .strict();

const AgentRunCostBreakdownSchema = z
  .object({
    provider: z.string().min(1).optional(),
    model: z.string().min(1),
    input_tokens: z.number().int().nonnegative(),
    output_tokens: z.number().int().nonnegative(),
    total_tokens: z.number().int().nonnegative(),
    input_usd: z.number().nonnegative(),
    output_usd: z.number().nonnegative(),
    total_usd: z.number().nonnegative(),
    estimated: z.boolean()
  })
  .strict();

const AgentRunCacheEffectivenessSchema = z
  .object({
    cache_enabled: z.boolean(),
    retrieval_corpus_hit: z.boolean().nullable(),
    context_index_hit: z.boolean().nullable(),
    reuse_ratio: z.number().min(0).max(1)
  })
  .strict();

const AgentRunWasteDriverSchema = z
  .object({
    category: z.string().min(1),
    label: z.string().min(1),
    tokens: z.number().int().nonnegative(),
    share: z.number().min(0).max(1),
    detail: z.string().min(1).optional()
  })
  .strict();

const AgentRunOptimizationSummarySchema = z
  .object({
    recommended_profile: z.enum(['safe', 'balanced', 'lean']),
    risk_level: z.enum(['low', 'medium', 'high']),
    recommendation_count: z.number().int().nonnegative(),
    savings_tokens: z.number().int().nonnegative(),
    savings_usd: z.number().nonnegative()
  })
  .strict();

const AgentRunExecutionSchema = z
  .object({
    mode: z.enum(['staged', 'inplace']).optional(),
    cost_profile: z.string().min(1).optional(),
    validation_profile: z.enum(['fast', 'standard', 'strict']).optional(),
    timeout_seconds: z.number().int().positive().optional(),
    max_model_steps: z.number().int().positive().optional(),
    retry_of_run_id: z.string().uuid().optional(),
    stale_after_seconds: z.number().int().positive().optional(),
    last_heartbeat_at: z.string().min(1).optional(),
    cancel_requested_at: z.string().min(1).optional(),
    interruption_reason: z.string().min(1).optional()
  })
  .strict();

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
    task_session_id: z.string().min(1).optional(),
    retrieval: z
      .object({
        strategy: z.string().min(1),
        selected_units: z.number().int().nonnegative(),
        skipped_units: z.number().int().nonnegative(),
        truncated: z.boolean()
      })
      .strict()
      .optional(),
    token_budget: AgentRunTokenBudgetSchema.optional(),
    token_usage: AgentRunTokenUsageSchema.optional(),
    cost_estimate: AgentRunCostBreakdownSchema.optional(),
    cost_actual: AgentRunCostBreakdownSchema.optional(),
    cache_effectiveness: AgentRunCacheEffectivenessSchema.optional(),
    waste_drivers: z.array(AgentRunWasteDriverSchema).optional(),
    optimization: AgentRunOptimizationSummarySchema.optional(),
    execution: AgentRunExecutionSchema.optional(),
    error: z.string().min(1).optional()
  })
  .strict();

export type AgentRunSummary = z.infer<typeof AgentRunSummarySchema>;
