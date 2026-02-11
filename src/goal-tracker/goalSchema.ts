/**
 * Goal schema (Zod).
 *
 * Goals are treated as “control signals” for agent behavior. In this repo,
 * they are stored as a YAML list inside a Markdown registry file and validated
 * for both schema correctness and hierarchy invariants.
 *
 * Important invariants encoded here:
 * - `primary` goals must have `parent_goal: null`
 * - non-primary goals must have a parent
 *
 * References:
 * - Storage format: `agent-cognition-research/registries/goals_registry.md`
 * - Higher-level invariants (hierarchy + alignment): `src/goal-tracker/goalStore.ts`
 */
import { z } from 'zod';

const DateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');

export const GoalLevel = z.enum(['primary', 'secondary', 'operational']);
export const GoalStatus = z.enum(['proposed', 'active', 'achieved', 'abandoned', 'modified']);

export const NonGoalSchema = z
  .object({
    exclusion: z.string().min(1),
    rationale: z.string().min(1),
    reconsideration_trigger: z.string().min(1)
  })
  .strict();

const GoalFieldsSchema = z
  .object({
    statement: z.string().min(1),
    level: GoalLevel,
    parent_goal: z.union([z.string().regex(/^GOAL-\d{3}$/), z.null()]),
    status: GoalStatus,
    priority: z.number().int().min(1).max(10),
    success_criteria: z.array(z.string()),
    failure_modes: z.array(z.string()),
    non_goals: z.array(NonGoalSchema),
    related_context: z.array(z.string().regex(/^CTX-\d{3,}$/)),
    metadata: z
      .object({
        created: DateString,
        updated: DateString,
        owner: z.string().min(1),
        tags: z.array(z.string())
      })
      .strict()
  })
  .strict();

function refineGoalParent(
  goal: { level: z.infer<typeof GoalLevel>; parent_goal: string | null },
  ctx: z.RefinementCtx
) {
  if (goal.level === 'primary' && goal.parent_goal !== null) {
    ctx.addIssue({
      code: 'custom',
      message: 'Primary goals must have parent_goal: null',
      path: ['parent_goal']
    });
  }
  if (goal.level !== 'primary' && goal.parent_goal === null) {
    ctx.addIssue({
      code: 'custom',
      message: 'Non-primary goals must have a parent_goal',
      path: ['parent_goal']
    });
  }
}

export const GoalEntrySchema = GoalFieldsSchema.extend({
  id: z.string().regex(/^GOAL-\d{3}$/, 'Expected GOAL-123 id')
}).superRefine(refineGoalParent);

export type GoalEntry = z.infer<typeof GoalEntrySchema>;

export const GoalDraftSchema = GoalFieldsSchema.extend({
  id: z
    .string()
    .regex(/^GOAL-(?:\d{3}|XXX)$/, 'Expected GOAL-XXX placeholder or GOAL-123 id')
    .optional()
}).superRefine(refineGoalParent);

export type GoalDraft = z.infer<typeof GoalDraftSchema>;
