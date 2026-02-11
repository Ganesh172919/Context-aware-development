/**
 * Iteration record schema (Zod).
 *
 * Iteration memory is an optional but important “research rigor” mechanism:
 * it records work as time-bounded iterations with explicit:
 * - objective,
 * - goals served,
 * - decisions created,
 * - context updated,
 * - files changed,
 * - outcome and timestamps,
 * - optional git snapshots for reproducibility.
 *
 * Like other stores, drafts allow an optional placeholder id (`ITER-XXX`).
 *
 * References:
 * - Store + invariants: `src/iteration-memory/iterationStore.ts`
 * - CLI surface: `cad iter ...` (see `src/cli/iterationCommands.ts`)
 */
import { z } from 'zod';

const DateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');

export const IterationStatus = z.enum(['in_progress', 'completed', 'abandoned']);

export const GitSnapshotSchema = z
  .object({
    head: z.string().min(1),
    status_porcelain: z.array(z.string())
  })
  .strict();

export const IterationSchema = z
  .object({
    id: z.string().regex(/^ITER-\d{3}$/, 'Expected ITER-123 id'),
    objective: z.string().min(1),
    status: IterationStatus,

    goals_served: z.array(z.string().regex(/^GOAL-\d{3}$/)),
    decisions_created: z.array(z.string().regex(/^DEC-\d{3}$/)),
    components_touched: z.array(z.string().regex(/^COMP-\d{3}$/)),
    context_updated: z.array(z.string().regex(/^CTX-\d{3,}$/)),

    start_state: z
      .object({
        git: GitSnapshotSchema.optional()
      })
      .strict(),

    changes: z
      .object({
        files: z.array(z.string())
      })
      .strict(),

    end_state: z
      .object({
        git: GitSnapshotSchema.optional()
      })
      .strict()
      .optional(),

    outcome: z
      .object({
        success: z.boolean(),
        unexpected_results: z.array(z.string())
      })
      .strict()
      .optional(),

    timestamps: z
      .object({
        started: DateString,
        completed: DateString.optional()
      })
      .strict(),

    duration_minutes: z.number().int().nonnegative().optional(),

    notes: z.string().min(1).optional(),

    tags: z.array(z.string())
  })
  .strict();

export type IterationRecord = z.infer<typeof IterationSchema>;

export const IterationDraftSchema = IterationSchema.omit({ id: true }).extend({
  id: z
    .string()
    .regex(/^ITER-(?:\d{3}|XXX)$/, 'Expected ITER-XXX placeholder or ITER-123 id')
    .optional()
});

export type IterationDraft = z.infer<typeof IterationDraftSchema>;
