import { z } from 'zod';
import { MonthBucketSchema, UuidSchema } from '../common.js';
import { EntitlementsSchema, PlanNameSchema, PlanStatusSchema } from '../shared/entitlements.js';

export const CloudEntitlementsSnapshotSchema = z
  .object({
    org_id: UuidSchema,
    plan: PlanNameSchema,
    plan_status: PlanStatusSchema,
    month_bucket: MonthBucketSchema,
    entitlements: EntitlementsSchema
  })
  .strict();

export type CloudEntitlementsSnapshot = z.infer<typeof CloudEntitlementsSnapshotSchema>;

