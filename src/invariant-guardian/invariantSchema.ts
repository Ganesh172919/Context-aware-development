/**
 * Invariant schema (Zod).
 *
 * Invariants are explicit constraints that shape or bound agent behavior.
 * They are stored as a YAML list inside a Markdown registry file and validated
 * to ensure the “rules of the system” remain parseable and structurally correct.
 *
 * References:
 * - Storage: `agent-cognition-research/registries/invariants_registry.md`
 * - Invariant Guardian checks: `src/cli/invariantCommands.ts`
 */
import { z } from 'zod';

const DateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');

export const InvariantCategory = z.enum([
  'functional',
  'safety',
  'performance',
  'architectural',
  'business'
]);
export const Severity = z.enum(['critical', 'high', 'medium', 'low']);

export const InvariantEntrySchema = z
  .object({
    id: z.string().regex(/^INV-\d{3}$/, 'Expected INV-123 id'),
    name: z.string().min(1),
    category: InvariantCategory,
    subcategory: z.string().min(1),

    statement: z
      .object({
        formal: z.string().min(1),
        informal: z.string().min(1)
      })
      .strict(),

    scope: z
      .object({
        components: z.array(z.string()),
        operations: z.array(z.string())
      })
      .strict(),

    verification: z
      .object({
        method: z.string().min(1),
        automated: z.boolean(),
        frequency: z.string().min(1),
        tool: z.string().min(1).optional()
      })
      .strict(),

    violation: z
      .object({
        detection: z.string().min(1),
        consequence: z.string().min(1),
        severity: Severity,
        recovery: z.string().min(1)
      })
      .strict(),

    rationale: z
      .object({
        why: z.string().min(1),
        origin: z.string().min(1)
      })
      .strict(),

    history: z
      .object({
        created: DateString,
        created_by: z.string().min(1),
        last_verified: DateString,
        verification_count: z.number().int().nonnegative()
      })
      .strict()
      .optional(),

    metadata: z
      .object({
        tags: z.array(z.string()),
        related_invariants: z.array(z.string()),
        exceptions: z.array(z.string())
      })
      .partial()
      .optional()
  })
  .strict();

export type InvariantEntry = z.infer<typeof InvariantEntrySchema>;
