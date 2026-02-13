/**
 * Retrieval profile schema and helpers.
 *
 * Profiles are optional named bundles of retrieval parameters used by:
 * - `cad ctx package`
 * - `cad ctx semsearch`
 * - `cad ctx eval`
 * - `cad ctx tune`
 *
 * The file format is YAML and intentionally lightweight:
 * - additive (existing defaults remain unchanged without profiles)
 * - deterministic (explicit numeric/boolean values only)
 */
import { z } from 'zod';
import type { RetrievalWeights } from './retrieval.js';

const PositiveInt = z.number().int().positive();
const RetrievalStrategySchema = z.enum(['legacy', 'hybrid-v2', 'adaptive-v1', 'adaptive-v2']);
export const RetrievalTuneObjectiveSchema = z.enum(['macro', 'worst_suite_recall']);
export type RetrievalTuneObjective = z.infer<typeof RetrievalTuneObjectiveSchema>;

export const RetrievalProfileHybridV2Schema = z
  .object({
    lexical_rarity_boost: z.number().finite().nonnegative().optional(),
    related_proximity_boost: z.number().finite().nonnegative().optional()
  })
  .strict();

export type RetrievalProfileHybridV2 = z.infer<typeof RetrievalProfileHybridV2Schema>;

export const RetrievalProfilePackageSchema = z
  .object({
    layer: z.number().int().min(1).max(4).optional(),
    budget_chars: PositiveInt.optional(),
    max_units: PositiveInt.optional(),
    include_deprecated: z.boolean().optional(),
    strategy: RetrievalStrategySchema.optional(),
    acceptance_weight: z.number().finite().nonnegative().optional(),
    hybrid_v2: RetrievalProfileHybridV2Schema.optional(),
    weights: z
      .object({
        core_type: z.number().finite().optional(),
        core_applies: z.number().finite().optional(),
        goal: z.number().finite().optional(),
        component: z.number().finite().optional(),
        task_token: z.number().finite().optional(),
        related: z.number().finite().optional()
      })
      .strict()
      .optional()
  })
  .strict();

export type RetrievalProfilePackage = z.infer<typeof RetrievalProfilePackageSchema>;

export const RetrievalProfileSemsearchSchema = z
  .object({
    limit: PositiveInt.optional(),
    dims: PositiveInt.optional(),
    include_deprecated: z.boolean().optional()
  })
  .strict();

export type RetrievalProfileSemsearch = z.infer<typeof RetrievalProfileSemsearchSchema>;

export const RetrievalProfileSchema = z
  .object({
    name: z.string().min(1),
    description: z.string().min(1).optional(),
    package: RetrievalProfilePackageSchema.optional(),
    semsearch: RetrievalProfileSemsearchSchema.optional()
  })
  .strict()
  .superRefine((value, ctx) => {
    if (!value.package && !value.semsearch) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Profile must include package and/or semsearch settings'
      });
    }
  });

export type RetrievalProfile = z.infer<typeof RetrievalProfileSchema>;

export const RetrievalProfilesDocumentSchema = z
  .object({
    version: z.literal(1).default(1),
    profiles: z.array(RetrievalProfileSchema).min(1)
  })
  .strict()
  .superRefine((doc, ctx) => {
    const seen = new Set<string>();
    for (const [index, profile] of doc.profiles.entries()) {
      const key = profile.name.trim().toLowerCase();
      if (seen.has(key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['profiles', index, 'name'],
          message: `Duplicate profile name: ${profile.name}`
        });
      }
      seen.add(key);
    }
  });

export type RetrievalProfilesDocument = z.infer<typeof RetrievalProfilesDocumentSchema>;

export function findRetrievalProfile(
  document: RetrievalProfilesDocument,
  name: string
): RetrievalProfile | undefined {
  const wanted = name.trim().toLowerCase();
  return document.profiles.find((profile) => profile.name.trim().toLowerCase() === wanted);
}

export function profileWeightsToRetrievalWeights(
  profile: RetrievalProfile
): Partial<RetrievalWeights> | undefined {
  const weights = profile.package?.weights;
  if (!weights) return undefined;
  return {
    ...(weights.core_type !== undefined ? { core_type: weights.core_type } : {}),
    ...(weights.core_applies !== undefined ? { core_applies: weights.core_applies } : {}),
    ...(weights.goal !== undefined ? { goal: weights.goal } : {}),
    ...(weights.component !== undefined ? { component: weights.component } : {}),
    ...(weights.task_token !== undefined ? { task_token: weights.task_token } : {}),
    ...(weights.related !== undefined ? { related: weights.related } : {})
  };
}
