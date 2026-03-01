import { describe, expect, it } from 'vitest';
import {
  mapStripeSubscriptionStatus,
  resolveCheckoutPriceId,
  resolvePlanFromStripe
} from '../src/lib/domain/billing/stripePlan';

describe('stripePlan', () => {
  const config = {
    STRIPE_PRICE_ID_PRO_MONTHLY: 'price_pro_m',
    STRIPE_PRICE_ID_PRO_ANNUAL: 'price_pro_a',
    STRIPE_PRICE_ID_TEAM_MONTHLY: 'price_team_m',
    STRIPE_PRICE_ID_TEAM_ANNUAL: 'price_team_a',
    STRIPE_PRICE_ID_ENTERPRISE_MONTHLY: 'price_ent_m',
    STRIPE_PRICE_ID_ENTERPRISE_ANNUAL: 'price_ent_a'
  } as const;

  it('resolves checkout price id for plan and interval', () => {
    const pro = resolveCheckoutPriceId({ config, plan: 'pro', interval: 'monthly' });
    expect(pro.priceId).toBe('price_pro_m');

    const teamAnnual = resolveCheckoutPriceId({ config, plan: 'team', interval: 'annual' });
    expect(teamAnnual.priceId).toBe('price_team_a');
  });

  it('prefers explicit metadata plan/interval when present', () => {
    const resolved = resolvePlanFromStripe({
      config,
      metadata: { plan: 'team', interval: 'annual' },
      priceIds: ['price_pro_m']
    });
    expect(resolved.source).toBe('metadata');
    expect(resolved.plan).toBe('team');
    expect(resolved.interval).toBe('annual');
  });

  it('selects highest tier when multiple price ids are present', () => {
    const resolved = resolvePlanFromStripe({
      config,
      priceIds: ['price_pro_m', 'price_team_m', 'price_ent_a']
    });
    expect(resolved.source).toBe('price_id');
    expect(resolved.plan).toBe('enterprise');
    expect(resolved.interval).toBe('annual');
    expect(resolved.priceId).toBe('price_ent_a');
  });

  it('falls back to pro when no mapping matches', () => {
    const resolved = resolvePlanFromStripe({
      config,
      priceIds: ['price_unknown_1']
    });
    expect(resolved.source).toBe('fallback');
    expect(resolved.plan).toBe('pro');
    expect(resolved.interval).toBe(null);
  });

  it('maps Stripe subscription status to billing status', () => {
    expect(mapStripeSubscriptionStatus('active')).toBe('active');
    expect(mapStripeSubscriptionStatus('trialing')).toBe('active');
    expect(mapStripeSubscriptionStatus('past_due')).toBe('past_due');
    expect(mapStripeSubscriptionStatus('unpaid')).toBe('past_due');
    expect(mapStripeSubscriptionStatus('canceled')).toBe('inactive');
  });
});

