/**
 * Context Unit schema (Zod).
 *
 * Context units are the “atomic memory” of ContextOS. They are stored as YAML
 * documents (typically one per file) under `Context/`, and are validated by
 * the CLI before being indexed or packaged for retrieval.
 *
 * Two schemas are defined here:
 * - `ContextUnitDraftSchema`: used for `cad ctx add` input files (allows `id` to be absent or `CTX-XXX`)
 * - `ContextUnitSchema`: used for persisted units (requires real `CTX-<digits>` id)
 *
 * Notes:
 * - Schemas are `.strict()`: unknown keys are rejected to prevent silent drift.
 * - Date strings use the `YYYY-MM-DD` convention across stores.
 *
 * References:
 * - Storage and fields: `docs/SCHEMA_REFERENCE.md` (Context Units)
 * - Example input: `docs/examples/context-unit.yml`
 */
import { z } from 'zod';

const DateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');

export const ContextUnitType = z.enum([
  'purpose',
  'constraint',
  'invariant',
  'decision',
  'tradeoff',
  'boundary',
  'assumption',
  'architecture_intent',
  'process',
  'definition',
  'principle'
]);

export const ContextScopeLevel = z.enum(['system', 'domain', 'module', 'component', 'detail']);
export const ContextTemporalScope = z.enum(['always', 'conditional', 'temporary']);

export const ContextSourceOrigin = z.enum(['repository', 'empirical', 'external']);
export const EvidenceKind = z.enum(['paraphrase', 'quote', 'experiment', 'test']);

export const ValidityState = z.enum(['confirmed', 'needs_confirmation', 'deprecated']);

export const Confidence = z.enum(['high', 'medium', 'low']);

const ContextUnitCoreSchema = z
  .object({
    type: ContextUnitType,
    scope: z.object({
      level: ContextScopeLevel,
      components: z.array(z.string()).min(1, 'scope.components must not be empty'),
      applies_to: z.array(z.string()).min(1, 'scope.applies_to must not be empty'),
      temporal: ContextTemporalScope
    }),
    statement: z.string().min(1),
    rationale: z.string().min(1),
    source: z.object({
      origin: ContextSourceOrigin,
      references: z.array(z.string()).min(1, 'source.references must not be empty')
    }),
    evidence: z.object({
      kind: EvidenceKind,
      details: z.string().min(1)
    }),
    validity: z.object({
      state: ValidityState,
      reviewed: DateString,
      review_interval_days: z.number().int().positive()
    }),
    confidence: Confidence,
    tags: z.array(z.string()),
    related: z.array(z.string()),
    last_reviewed: DateString
  })
  .strict();

export const ContextUnitDraftSchema = ContextUnitCoreSchema.extend({
  id: z
    .string()
    .regex(/^CTX-(?:\d{3,}|XXX)$/, 'Expected CTX-XXX placeholder or CTX-123 id')
    .optional()
});

export type ContextUnitDraft = z.infer<typeof ContextUnitDraftSchema>;

export const ContextUnitSchema = ContextUnitCoreSchema.extend({
  id: z.string().regex(/^CTX-\d{3,}$/, 'Expected CTX-123 id'),
  __meta: z
    .object({
      file: z.string(),
      docIndex: z.number().int().nonnegative()
    })
    .optional()
}).strict();

export type ContextUnit = z.infer<typeof ContextUnitSchema>;
