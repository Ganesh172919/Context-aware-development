import { z } from 'zod';
import { IsoDateTimeSchema, MonthBucketSchema, JsonRecordSchema } from '../common.js';

export const RecommendationPrioritySchema = z.enum(['high', 'medium', 'low']);
export type RecommendationPriority = z.infer<typeof RecommendationPrioritySchema>;

export const RecommendationActionTypeSchema = z.enum([
  'upgrade_plan',
  'open_dashboard',
  'create_run',
  'install_plugin'
]);
export type RecommendationActionType = z.infer<typeof RecommendationActionTypeSchema>;

export const RecommendationSchema = z
  .object({
    id: z.string().min(1).max(200),
    priority: RecommendationPrioritySchema,
    title: z.string().min(1).max(200),
    description: z.string().min(1).max(2000),
    action: z
      .object({
        type: RecommendationActionTypeSchema,
        path: z.string().min(1).max(500)
      })
      .strict(),
    evidence: JsonRecordSchema
  })
  .strict();

export type Recommendation = z.infer<typeof RecommendationSchema>;

export const CloudRecommendationsListResponseSchema = z
  .object({
    generated_at: IsoDateTimeSchema,
    month_bucket: MonthBucketSchema.optional(),
    recommendations: z.array(RecommendationSchema)
  })
  .strict();

export type CloudRecommendationsListResponse = z.infer<
  typeof CloudRecommendationsListResponseSchema
>;

