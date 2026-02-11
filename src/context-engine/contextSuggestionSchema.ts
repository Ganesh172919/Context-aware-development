/**
 * Context suggestion schemas.
 *
 * A "context suggestion" is a proposed Context Unit derived from change signals
 * (git status/diff, component/registry touches, working-tree summaries).
 *
 * Suggestions are stored as local runtime state (typically under `.cad/suggestions/`)
 * and have an explicit lifecycle:
 *
 *   open -> applied (creates a real Context Unit) OR dismissed (records rationale)
 *
 * This file defines strict Zod schemas for:
 * - `ContextSuggestion` (single suggestion record)
 * - `ContextSuggestionBatch` (batch generated from a single change-signal capture)
 *
 * Where it is used:
 * - `src/context-engine/contextSuggestion.ts` (generation + apply/dismiss + listing)
 * - `cad ctx suggest ...` commands (see `src/cli/contextCommands.ts`)
 */
import { z } from 'zod';
import { ContextUnitDraftSchema } from './contextUnitSchema.js';

const IsoDateTime = z.string().datetime({ offset: true });
const DateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');
const SuggestionId = z.string().regex(/^SUG-[A-Z0-9]{8}(?:-\d+)?$/, 'Expected SUG-XXXXXXXX');

export const ContextSuggestionReasonSchema = z.enum([
  'changed_component',
  'registry_update',
  'cross_store_alignment',
  'working_tree_summary'
]);

export type ContextSuggestionReason = z.infer<typeof ContextSuggestionReasonSchema>;

export const ContextSuggestionStatusSchema = z.enum(['open', 'applied', 'dismissed']);

export type ContextSuggestionStatus = z.infer<typeof ContextSuggestionStatusSchema>;

export const ContextSuggestionSignalSchema = z
  .object({
    generated_at: IsoDateTime,
    mode: z.enum(['status', 'diff', 'since']),
    since: z.string().min(1).optional(),
    changed_files: z.array(z.string()),
    touched_components: z.array(z.string()),
    registry_changes: z.array(z.string()),
    has_uncommitted_changes: z.boolean()
  })
  .strict();

export const ContextSuggestionResolutionSchema = z
  .object({
    resolved_at: IsoDateTime,
    applied_context_id: z
      .string()
      .regex(/^CTX-\d{3,}$/)
      .optional(),
    dismissed_reason: z.string().min(1).optional()
  })
  .strict()
  .superRefine((value, ctx) => {
    if (!value.applied_context_id && !value.dismissed_reason) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Resolution requires applied_context_id or dismissed_reason'
      });
    }
  });

export const ContextSuggestionSchema = z
  .object({
    id: SuggestionId,
    status: ContextSuggestionStatusSchema,
    created_at: IsoDateTime,
    updated_at: IsoDateTime,
    created_on: DateString,
    title: z.string().min(1),
    rationale: z.string().min(1),
    reason: ContextSuggestionReasonSchema,
    signal: ContextSuggestionSignalSchema,
    draft: ContextUnitDraftSchema,
    metadata: z
      .object({
        source: z.literal('change_signals'),
        fingerprint: z.string().min(8),
        component_id: z
          .string()
          .regex(/^COMP-\d{3}$/)
          .optional()
      })
      .strict(),
    resolution: ContextSuggestionResolutionSchema.optional()
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.status !== 'open' && !value.resolution) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Non-open suggestion requires resolution details'
      });
    }
  });

export type ContextSuggestion = z.infer<typeof ContextSuggestionSchema>;

export const ContextSuggestionBatchSchema = z
  .object({
    generated_at: IsoDateTime,
    signal: ContextSuggestionSignalSchema,
    suggestions: z.array(ContextSuggestionSchema)
  })
  .strict();

export type ContextSuggestionBatch = z.infer<typeof ContextSuggestionBatchSchema>;
