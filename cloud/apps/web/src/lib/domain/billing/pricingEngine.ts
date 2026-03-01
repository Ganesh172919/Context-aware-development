/**
 * Pricing Engine — Centralized pricing configuration and invoice projection.
 *
 * Manages plan tiers, Stripe price IDs, and projects overages from the
 * billing_usage_ledger into Stripe invoice items.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import type { PlanName } from '@/lib/api/entitlements';

// ---------------------------------------------------------------------------
// Plan Pricing Configuration
// ---------------------------------------------------------------------------

export interface PlanPricing {
  plan: PlanName;
  displayName: string;
  monthlyPriceCents: number;
  annualPriceCents: number;
  stripePriceIdMonthly: string;
  stripePriceIdAnnual: string;
  overageRates: OverageRates;
}

export interface OverageRates {
  /** Cost per additional agent run beyond plan limit (cents). */
  agentRunCents: number;
  /** Cost per 1M additional input tokens (cents). */
  inputTokensPer1MCents: number;
  /** Cost per 1M additional output tokens (cents). */
  outputTokensPer1MCents: number;
  /** Cost per additional GB of storage per month (cents). */
  storagePerGBCents: number;
  /** Cost per additional plugin execution (cents). */
  pluginExecutionCents: number;
}

// Price IDs from env (injected at deploy time)
const ENV_PREFIX = 'STRIPE_PRICE_ID_';

function envPrice(suffix: string): string {
  return (process.env[`${ENV_PREFIX}${suffix}`] ?? '').trim();
}

const PLAN_PRICING: Record<PlanName, PlanPricing> = {
  free: {
    plan: 'free',
    displayName: 'Free',
    monthlyPriceCents: 0,
    annualPriceCents: 0,
    stripePriceIdMonthly: '',
    stripePriceIdAnnual: '',
    overageRates: {
      agentRunCents: 0,
      inputTokensPer1MCents: 0,
      outputTokensPer1MCents: 0,
      storagePerGBCents: 0,
      pluginExecutionCents: 0
    }
  },
  pro: {
    plan: 'pro',
    displayName: 'Pro',
    monthlyPriceCents: 2900,
    annualPriceCents: 29000,
    stripePriceIdMonthly: envPrice('PRO_MONTHLY'),
    stripePriceIdAnnual: envPrice('PRO_ANNUAL'),
    overageRates: {
      agentRunCents: 5,
      inputTokensPer1MCents: 150,
      outputTokensPer1MCents: 500,
      storagePerGBCents: 50,
      pluginExecutionCents: 1
    }
  },
  team: {
    plan: 'team',
    displayName: 'Team',
    monthlyPriceCents: 7900,
    annualPriceCents: 79000,
    stripePriceIdMonthly: envPrice('TEAM_MONTHLY'),
    stripePriceIdAnnual: envPrice('TEAM_ANNUAL'),
    overageRates: {
      agentRunCents: 3,
      inputTokensPer1MCents: 100,
      outputTokensPer1MCents: 350,
      storagePerGBCents: 30,
      pluginExecutionCents: 1
    }
  },
  enterprise: {
    plan: 'enterprise',
    displayName: 'Enterprise',
    monthlyPriceCents: 0, // custom pricing
    annualPriceCents: 0,
    stripePriceIdMonthly: envPrice('ENTERPRISE_MONTHLY'),
    stripePriceIdAnnual: envPrice('ENTERPRISE_ANNUAL'),
    overageRates: {
      agentRunCents: 2,
      inputTokensPer1MCents: 75,
      outputTokensPer1MCents: 250,
      storagePerGBCents: 20,
      pluginExecutionCents: 0
    }
  }
};

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------

export function getPlanPricing(plan: PlanName): PlanPricing {
  return PLAN_PRICING[plan];
}

export function getAllPlanPricing(): PlanPricing[] {
  return Object.values(PLAN_PRICING);
}

// ---------------------------------------------------------------------------
// Invoice Projection
// ---------------------------------------------------------------------------

export interface LedgerRow {
  metric: string;
  used: number;
  limit: number;
}

export interface InvoiceProjection {
  plan: PlanName;
  monthBucket: string;
  basePriceCents: number;
  overageItems: OverageItem[];
  totalOverageCents: number;
  projectedTotalCents: number;
}

export interface OverageItem {
  metric: string;
  used: number;
  included: number;
  overage: number;
  rateDescription: string;
  overageCents: number;
}

/**
 * Project invoice overages from the billing_usage_ledger for a given org/month.
 */
export async function projectInvoice(
  admin: SupabaseClient,
  orgId: string,
  monthBucket: string,
  plan: PlanName
): Promise<InvoiceProjection> {
  const pricing = PLAN_PRICING[plan];

  const { data, error } = await admin
    .from('billing_usage_ledger')
    .select('metric,used,included_limit')
    .eq('org_id', orgId)
    .eq('month_bucket', monthBucket);

  if (error) throw new Error(error.message);

  const rows = (data ?? []) as Array<{ metric: string; used: number; included_limit: number }>;
  const overageItems: OverageItem[] = [];

  for (const row of rows) {
    const overage = Math.max(0, row.used - row.included_limit);
    if (overage <= 0) continue;

    const item = computeOverageItem(row.metric, overage, row.used, row.included_limit, pricing.overageRates);
    if (item) overageItems.push(item);
  }

  const totalOverageCents = overageItems.reduce((sum, item) => sum + item.overageCents, 0);

  return {
    plan,
    monthBucket,
    basePriceCents: pricing.monthlyPriceCents,
    overageItems,
    totalOverageCents,
    projectedTotalCents: pricing.monthlyPriceCents + totalOverageCents
  };
}

function computeOverageItem(
  metric: string,
  overage: number,
  used: number,
  included: number,
  rates: OverageRates
): OverageItem | null {
  switch (metric) {
    case 'agent_runs':
      return {
        metric,
        used,
        included,
        overage,
        rateDescription: `${rates.agentRunCents}¢/run`,
        overageCents: overage * rates.agentRunCents
      };
    case 'input_tokens':
      return {
        metric,
        used,
        included,
        overage,
        rateDescription: `${rates.inputTokensPer1MCents}¢/1M tokens`,
        overageCents: Math.ceil((overage / 1_000_000) * rates.inputTokensPer1MCents)
      };
    case 'output_tokens':
      return {
        metric,
        used,
        included,
        overage,
        rateDescription: `${rates.outputTokensPer1MCents}¢/1M tokens`,
        overageCents: Math.ceil((overage / 1_000_000) * rates.outputTokensPer1MCents)
      };
    case 'storage_bytes':
      return {
        metric,
        used,
        included,
        overage,
        rateDescription: `${rates.storagePerGBCents}¢/GB`,
        overageCents: Math.ceil((overage / (1024 * 1024 * 1024)) * rates.storagePerGBCents)
      };
    case 'plugin_executions':
      return {
        metric,
        used,
        included,
        overage,
        rateDescription: `${rates.pluginExecutionCents}¢/execution`,
        overageCents: overage * rates.pluginExecutionCents
      };
    default:
      return null;
  }
}
