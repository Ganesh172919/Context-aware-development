import type { PlanName } from '@/lib/api/entitlements';

export type BillingInterval = 'monthly' | 'annual';

export type StripePriceConfig = {
  STRIPE_PRICE_PRO_MONTHLY?: string | null;
  STRIPE_PRICE_ID_PRO_MONTHLY?: string | null;
  STRIPE_PRICE_ID_PRO_ANNUAL?: string | null;
  STRIPE_PRICE_ID_TEAM_MONTHLY?: string | null;
  STRIPE_PRICE_ID_TEAM_ANNUAL?: string | null;
  STRIPE_PRICE_ID_ENTERPRISE_MONTHLY?: string | null;
  STRIPE_PRICE_ID_ENTERPRISE_ANNUAL?: string | null;
};

type StripePriceMapping = {
  plan: PlanName;
  interval: BillingInterval;
  priceId: string;
  sourceEnvKey: keyof StripePriceConfig;
};

function normalizePriceId(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function asPlanName(value: unknown): PlanName | null {
  const normalized = String(value ?? '')
    .trim()
    .toLowerCase();
  if (normalized === 'enterprise') return 'enterprise';
  if (normalized === 'team') return 'team';
  if (normalized === 'pro') return 'pro';
  if (normalized === 'free') return 'free';
  return null;
}

function asInterval(value: unknown): BillingInterval | null {
  const normalized = String(value ?? '')
    .trim()
    .toLowerCase();
  if (normalized === 'annual' || normalized === 'yearly') return 'annual';
  if (normalized === 'monthly') return 'monthly';
  return null;
}

function tierRank(plan: PlanName): number {
  if (plan === 'enterprise') return 4;
  if (plan === 'team') return 3;
  if (plan === 'pro') return 2;
  return 1;
}

function knownPriceMappings(config: StripePriceConfig): StripePriceMapping[] {
  const mappings: StripePriceMapping[] = [];

  const proMonthly = normalizePriceId(config.STRIPE_PRICE_ID_PRO_MONTHLY) || normalizePriceId(config.STRIPE_PRICE_PRO_MONTHLY);
  if (proMonthly) {
    mappings.push({
      plan: 'pro',
      interval: 'monthly',
      priceId: proMonthly,
      sourceEnvKey: config.STRIPE_PRICE_ID_PRO_MONTHLY ? 'STRIPE_PRICE_ID_PRO_MONTHLY' : 'STRIPE_PRICE_PRO_MONTHLY'
    });
  }

  const proAnnual = normalizePriceId(config.STRIPE_PRICE_ID_PRO_ANNUAL);
  if (proAnnual) mappings.push({ plan: 'pro', interval: 'annual', priceId: proAnnual, sourceEnvKey: 'STRIPE_PRICE_ID_PRO_ANNUAL' });

  const teamMonthly = normalizePriceId(config.STRIPE_PRICE_ID_TEAM_MONTHLY);
  if (teamMonthly) mappings.push({ plan: 'team', interval: 'monthly', priceId: teamMonthly, sourceEnvKey: 'STRIPE_PRICE_ID_TEAM_MONTHLY' });

  const teamAnnual = normalizePriceId(config.STRIPE_PRICE_ID_TEAM_ANNUAL);
  if (teamAnnual) mappings.push({ plan: 'team', interval: 'annual', priceId: teamAnnual, sourceEnvKey: 'STRIPE_PRICE_ID_TEAM_ANNUAL' });

  const entMonthly = normalizePriceId(config.STRIPE_PRICE_ID_ENTERPRISE_MONTHLY);
  if (entMonthly) mappings.push({ plan: 'enterprise', interval: 'monthly', priceId: entMonthly, sourceEnvKey: 'STRIPE_PRICE_ID_ENTERPRISE_MONTHLY' });

  const entAnnual = normalizePriceId(config.STRIPE_PRICE_ID_ENTERPRISE_ANNUAL);
  if (entAnnual) mappings.push({ plan: 'enterprise', interval: 'annual', priceId: entAnnual, sourceEnvKey: 'STRIPE_PRICE_ID_ENTERPRISE_ANNUAL' });

  return mappings;
}

export function resolveCheckoutPriceId(options: {
  config: StripePriceConfig;
  plan: Exclude<PlanName, 'free'>;
  interval: BillingInterval;
}): { plan: Exclude<PlanName, 'free'>; interval: BillingInterval; priceId: string } {
  const mappings = knownPriceMappings(options.config);
  const match = mappings.find((m) => m.plan === options.plan && m.interval === options.interval);
  if (!match) {
    throw new Error(
      `Missing Stripe price id for plan=${options.plan} interval=${options.interval}. Configure STRIPE_PRICE_ID_* env vars.`
    );
  }
  return { plan: options.plan, interval: options.interval, priceId: match.priceId };
}

export type StripePlanSelection = {
  plan: PlanName;
  interval: BillingInterval | null;
  priceId: string | null;
  source: 'metadata' | 'price_id' | 'fallback';
};

export function resolvePlanFromStripe(options: {
  config: StripePriceConfig;
  metadata?: Record<string, unknown> | null;
  priceIds?: string[] | null;
}): StripePlanSelection {
  const meta = options.metadata ?? null;
  if (meta && typeof meta === 'object') {
    const plan = asPlanName((meta as Record<string, unknown>).plan);
    if (plan) {
      const interval = asInterval((meta as Record<string, unknown>).interval);
      return { plan, interval, priceId: null, source: 'metadata' };
    }
  }

  const mappings = knownPriceMappings(options.config);
  const byPriceId = new Map(mappings.map((m) => [m.priceId, m] as const));

  const ids = (options.priceIds ?? []).map((id) => normalizePriceId(id)).filter((id) => id.length > 0);
  const matched = ids
    .map((id) => byPriceId.get(id) ?? null)
    .filter((m): m is StripePriceMapping => m !== null);

  if (matched.length > 0) {
    matched.sort((a, b) => tierRank(b.plan) - tierRank(a.plan));
    const best = matched[0]!;
    return { plan: best.plan, interval: best.interval, priceId: best.priceId, source: 'price_id' };
  }

  // Backward-compatible default: treat paid subscriptions with unknown price IDs as Pro.
  return { plan: 'pro', interval: null, priceId: null, source: 'fallback' };
}

export type BillingCustomerStatus = 'active' | 'past_due' | 'inactive';

export function mapStripeSubscriptionStatus(status: unknown): BillingCustomerStatus {
  const normalized = String(status ?? '').trim().toLowerCase();
  if (normalized === 'active' || normalized === 'trialing') return 'active';
  if (normalized === 'past_due' || normalized === 'unpaid') return 'past_due';
  return 'inactive';
}

