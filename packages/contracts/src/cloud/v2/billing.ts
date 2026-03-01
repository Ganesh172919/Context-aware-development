import { z } from 'zod';
import { IsoDateTimeSchema, MonthBucketSchema, UuidSchema } from '../common.js';
import { EntitlementsSchema, PlanNameSchema, PlanStatusSchema } from '../shared/entitlements.js';
import { UsageLedgerMetricSchema } from '../shared/usage.js';

export const BillingCustomerSchema = z
  .object({
    plan: PlanNameSchema,
    status: z.string().min(1).max(40),
    current_period_end: IsoDateTimeSchema.nullable(),
    stripe_customer_id: z.string().nullable(),
    stripe_subscription_id: z.string().nullable(),
    updated_at: IsoDateTimeSchema.nullable()
  })
  .strict();

export type BillingCustomer = z.infer<typeof BillingCustomerSchema>;

export const CloudBillingSubscriptionSchema = z
  .object({
    subscription: BillingCustomerSchema,
    entitlements: EntitlementsSchema,
    month_bucket: MonthBucketSchema,
    metered_usage_cents: z.number().int()
  })
  .strict();

export type CloudBillingSubscription = z.infer<typeof CloudBillingSubscriptionSchema>;

export const BillingUsageMetricRowSchema = z
  .object({
    metric: UsageLedgerMetricSchema.or(z.string()),
    quantity: z.number().int().min(0),
    unit_cost_micros: z.number().int().min(0),
    amount_cents: z.number().int(),
    updated_at: IsoDateTimeSchema
  })
  .strict();

export type BillingUsageMetricRow = z.infer<typeof BillingUsageMetricRowSchema>;

export const BillingUsageMonthSchema = z
  .object({
    month_bucket: MonthBucketSchema,
    metrics: z.array(BillingUsageMetricRowSchema),
    subtotal_cents: z.number().int()
  })
  .strict();

export type BillingUsageMonth = z.infer<typeof BillingUsageMonthSchema>;

export const CloudBillingUsageWindowSchema = z
  .object({
    requested_month: MonthBucketSchema,
    window_months: z.number().int().min(1).max(24),
    months: z.array(BillingUsageMonthSchema),
    total_cents: z.number().int()
  })
  .strict();

export type CloudBillingUsageWindow = z.infer<typeof CloudBillingUsageWindowSchema>;

