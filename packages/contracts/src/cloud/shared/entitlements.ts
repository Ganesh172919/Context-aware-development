import { z } from 'zod';

export const PlanNameSchema = z.enum(['free', 'pro', 'team', 'enterprise']);
export type PlanName = z.infer<typeof PlanNameSchema>;

export const PlanStatusSchema = z.enum(['active', 'inactive']);
export type PlanStatus = z.infer<typeof PlanStatusSchema>;

export const EntitlementsSchema = z
  .object({
    plan: PlanNameSchema,
    planStatus: PlanStatusSchema,
    limits: z
      .object({
        projects: z.number().int().min(0),
        bundleRetentionDays: z.number().int().min(0),
        bundleRetentionMaxVersions: z.number().int().min(0),
        bundleMaxBytes: z.number().int().min(0),
        metricsRetentionDays: z.number().int().min(0),
        metricsMaxBytes: z.number().int().min(0),
        apiRpm: z.number().int().min(0),
        apiMonthlyRequests: z.number().int().min(0),
        agentRunsMonthly: z.number().int().min(0),
        tokenInputMonthly: z.number().int().min(0),
        tokenOutputMonthly: z.number().int().min(0),
        pluginPublishMonthly: z.number().int().min(0)
      })
      .strict(),
    features: z
      .object({
        automations: z.boolean(),
        privatePlugins: z.boolean(),
        enterpriseSso: z.boolean(),
        auditExport: z.boolean(),
        publicPlugins: z.boolean(),
        agentRuns: z.boolean(),
        recommendations: z.boolean()
      })
      .strict()
  })
  .strict();

export type Entitlements = z.infer<typeof EntitlementsSchema>;

