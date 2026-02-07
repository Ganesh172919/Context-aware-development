/**
 * Decision schema (Zod).
 *
 * Decision records exist to preserve rationale and alternatives so work can
 * compound over time instead of re-litigating the same questions.
 *
 * Storage is a YAML list inside a Markdown registry (`decision_history.md`).
 * This schema defines both:
 * - persisted entries (`DecisionEntrySchema`, concrete `DEC-###` ids), and
 * - drafts (`DecisionDraftSchema`, optional `DEC-XXX` placeholder).
 *
 * References:
 * - Storage: `agent-cognition-research/registries/decision_history.md`
 * - CLI: `cad decision|dec ...` (see `src/cli/decisionCommands.ts`)
 */
import { z } from 'zod';

const DateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');

export const DecisionType = z.enum(['architectural', 'design', 'priority', 'scope', 'process']);
export const DecisionStatus = z.enum(['proposed', 'decided', 'superseded', 'reversed']);
export const Confidence = z.enum(['high', 'medium', 'low']);
export const Reversibility = z.enum(['easy', 'moderate', 'difficult', 'irreversible']);

export const DecisionEntrySchema = z
  .object({
    id: z.string().regex(/^DEC-\d{3}$/, 'Expected DEC-123 id'),
    title: z.string().min(1),
    type: DecisionType,
    status: DecisionStatus,

    decision: z
      .object({
        statement: z.string().min(1),
        rationale: z.string().min(1)
      })
      .strict(),

    context: z
      .object({
        situation: z.string().min(1),
        constraints: z.array(z.string()),
        goals_active: z.array(z.string()),
        system_state: z.string().min(1)
      })
      .strict(),

    alternatives: z.array(
      z
        .object({
          option: z.string().min(1),
          pros: z.array(z.string()),
          cons: z.array(z.string()),
          rejection_reason: z.string().min(1)
        })
        .strict()
    ),

    consequences: z
      .object({
        expected: z.array(z.string()),
        actual: z.array(z.string())
      })
      .strict(),

    relationships: z
      .object({
        components_affected: z.array(z.string()),
        supersedes: z.union([z.string(), z.null()]),
        superseded_by: z.union([z.string(), z.null()]),
        related_decisions: z.array(z.string())
      })
      .strict(),

    timeline: z
      .object({
        proposed: DateString,
        decided: DateString,
        implemented: DateString,
        reviewed: z.union([DateString, z.null()])
      })
      .strict(),

    metadata: z
      .object({
        decision_maker: z.string().min(1),
        confidence: Confidence,
        reversibility: Reversibility,
        tags: z.array(z.string())
      })
      .strict()
  })
  .strict();

export type DecisionEntry = z.infer<typeof DecisionEntrySchema>;

export const DecisionDraftSchema = DecisionEntrySchema.omit({ id: true }).extend({
  id: z
    .string()
    .regex(/^DEC-(?:\d{3}|XXX)$/, 'Expected DEC-XXX placeholder or DEC-123 id')
    .optional()
});

export type DecisionDraft = z.infer<typeof DecisionDraftSchema>;
