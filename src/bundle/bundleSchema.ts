/**
 * Bundle schema + stable normalization helpers.
 *
 * Bundles are portable JSON artifacts used to transfer the repository’s
 * cognitive state (context units + registries + iterations) between agents
 * without requiring a server.
 *
 * `stableStringify()` produces a deterministic JSON representation by:
 * - sorting object keys lexicographically,
 * - recursively normalizing nested structures,
 * - dropping `undefined` values.
 *
 * This enables conflict detection based on content equivalence rather than
 * superficial formatting differences.
 *
 * References:
 * - CLI bundle commands: `src/cli/bundleCommands.ts`
 * - Format overview: `docs/SCHEMA_REFERENCE.md` (Bundles)
 */
import { z } from 'zod';
import { ComponentEntrySchema } from '../component-registry/componentSchema.js';
import { ContextUnitSchema } from '../context-engine/contextUnitSchema.js';
import { DecisionEntrySchema } from '../decision-recorder/decisionSchema.js';
import { GoalEntrySchema } from '../goal-tracker/goalSchema.js';
import { InvariantEntrySchema } from '../invariant-guardian/invariantSchema.js';
import { IterationSchema } from '../iteration-memory/iterationSchema.js';
import { ContextSuggestionSchema } from '../context-engine/contextSuggestionSchema.js';
import { RetrievalFeedbackEventSchema } from '../runtime/feedbackStore.js';
import { ProductivityEventSchema, TaskSessionSchema } from '../runtime/taskSession.js';

export const CadBundleRuntimeSchema = z
  .object({
    feedback_events: z.array(RetrievalFeedbackEventSchema).optional(),
    productivity_events: z.array(ProductivityEventSchema).optional(),
    task_sessions: z.array(TaskSessionSchema).optional(),
    suggestions: z.array(ContextSuggestionSchema).optional()
  })
  .strict();

export const CadBundleSchema = z
  .object({
    schema_version: z.union([z.literal(1), z.literal(2)]),
    generated_at: z.string().min(1),
    context_units: z.array(ContextUnitSchema).optional(),
    goals: z.array(GoalEntrySchema).optional(),
    invariants: z.array(InvariantEntrySchema).optional(),
    decisions: z.array(DecisionEntrySchema).optional(),
    components: z.array(ComponentEntrySchema).optional(),
    iterations: z.array(IterationSchema).optional(),
    runtime: CadBundleRuntimeSchema.optional()
  })
  .strict();

export type CadBundle = z.infer<typeof CadBundleSchema>;
export type CadBundleRuntime = z.infer<typeof CadBundleRuntimeSchema>;

function normalizeValue(value: unknown): unknown {
  if (value === null) return null;
  if (Array.isArray(value)) return value.map((v) => normalizeValue(v));
  if (typeof value !== 'object') return value;

  const record = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(record).sort((a, b) => a.localeCompare(b))) {
    const v = record[key];
    if (v === undefined) continue;
    out[key] = normalizeValue(v);
  }
  return out;
}

export function stableStringify(value: unknown): string {
  return JSON.stringify(normalizeValue(value));
}
