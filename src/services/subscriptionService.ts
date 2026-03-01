/**
 * Subscription Service — End-to-end subscription lifecycle orchestration.
 *
 * Bridges billing infrastructure with tenant management:
 *   - Trial → paid → enterprise lifecycle
 *   - Plan change orchestration with prorating
 *   - Entitlement resolution engine
 *   - Grace period management
 *   - Dunning (failed payment recovery)
 *   - Subscription analytics
 *   - Upgrade/downgrade path recommendations
 */

import { randomUUID } from 'node:crypto';
import { createLogger } from '../core/logging/logger.js';

const log = createLogger('subscription-service');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type SubscriptionTier = 'free' | 'pro' | 'team' | 'enterprise';
export type SubscriptionStatus = 'trialing' | 'active' | 'past_due' | 'grace_period' | 'canceled' | 'expired';
export type BillingInterval = 'monthly' | 'yearly';

export interface Subscription {
  id: string;
  tenantId: string;
  userId: string;
  tier: SubscriptionTier;
  status: SubscriptionStatus;
  billingInterval: BillingInterval;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  trialEndsAt?: string;
  canceledAt?: string;
  cancelAtPeriodEnd: boolean;
  gracePeriodEndsAt?: string;
  seats: number;
  maxSeats: number;
  externalProviderId?: string; // Stripe subscription ID
  entitlements: Entitlement[];
  paymentHistory: PaymentRecord[];
  dunningState: DunningState;
  createdAt: string;
  updatedAt: string;
  metadata: Record<string, unknown>;
}

export interface Entitlement {
  feature: string;
  enabled: boolean;
  limit?: number;         // -1 = unlimited
  currentUsage?: number;
  resetPeriod?: 'daily' | 'monthly' | 'never';
}

export interface PaymentRecord {
  id: string;
  subscriptionId: string;
  amountCents: number;
  currency: string;
  status: 'succeeded' | 'failed' | 'pending' | 'refunded';
  invoiceId?: string;
  paidAt?: string;
  failureReason?: string;
  createdAt: string;
}

export interface DunningState {
  failedAttempts: number;
  lastAttemptAt?: string;
  nextRetryAt?: string;
  maxRetries: number;
  status: 'none' | 'retrying' | 'exhausted';
}

export interface PlanChangeRequest {
  subscriptionId: string;
  newTier: SubscriptionTier;
  newInterval?: BillingInterval;
  newSeats?: number;
  initiatedBy: string;
  immediate?: boolean;
}

export interface PlanChangeResult {
  subscription: Subscription;
  prorationAmountCents: number;
  previousTier: SubscriptionTier;
  newTier: SubscriptionTier;
  effectiveAt: string;
}

export interface SubscriptionAnalytics {
  totalSubscriptions: number;
  byTier: Record<SubscriptionTier, number>;
  byStatus: Record<SubscriptionStatus, number>;
  mrr: number; // Monthly Recurring Revenue in cents
  arr: number; // Annual Recurring Revenue in cents
  trialConversionRate: number;
  churnRate: number;
  averageRevenuePerUser: number;
  computedAt: string;
}

export interface UpgradeRecommendation {
  currentTier: SubscriptionTier;
  recommendedTier: SubscriptionTier;
  reasons: string[];
  estimatedMonthlySavings?: number;
  featureGains: string[];
}

// ---------------------------------------------------------------------------
// Pricing
// ---------------------------------------------------------------------------

const TIER_PRICING: Record<SubscriptionTier, Record<BillingInterval, number>> = {
  free: { monthly: 0, yearly: 0 },
  pro: { monthly: 2900, yearly: 29000 },
  team: { monthly: 9900, yearly: 99000 },
  enterprise: { monthly: 49900, yearly: 499000 },
};

// ---------------------------------------------------------------------------
// Default entitlements per tier
// ---------------------------------------------------------------------------

const TIER_ENTITLEMENTS: Record<SubscriptionTier, Entitlement[]> = {
  free: [
    { feature: 'agent_runs', enabled: true, limit: 10, currentUsage: 0, resetPeriod: 'daily' },
    { feature: 'api_access', enabled: true, limit: 1000, currentUsage: 0, resetPeriod: 'monthly' },
    { feature: 'plugins', enabled: true, limit: 3 },
    { feature: 'custom_models', enabled: false },
    { feature: 'sso', enabled: false },
    { feature: 'priority_support', enabled: false },
    { feature: 'audit_logs', enabled: false },
    { feature: 'custom_domain', enabled: false },
  ],
  pro: [
    { feature: 'agent_runs', enabled: true, limit: 200, currentUsage: 0, resetPeriod: 'daily' },
    { feature: 'api_access', enabled: true, limit: 50000, currentUsage: 0, resetPeriod: 'monthly' },
    { feature: 'plugins', enabled: true, limit: 20 },
    { feature: 'custom_models', enabled: true, limit: 3 },
    { feature: 'sso', enabled: false },
    { feature: 'priority_support', enabled: true },
    { feature: 'audit_logs', enabled: true, limit: 30 }, // 30-day retention
    { feature: 'custom_domain', enabled: true, limit: 1 },
  ],
  team: [
    { feature: 'agent_runs', enabled: true, limit: -1 },
    { feature: 'api_access', enabled: true, limit: 200000, currentUsage: 0, resetPeriod: 'monthly' },
    { feature: 'plugins', enabled: true, limit: 50 },
    { feature: 'custom_models', enabled: true, limit: 10 },
    { feature: 'sso', enabled: true },
    { feature: 'priority_support', enabled: true },
    { feature: 'audit_logs', enabled: true, limit: 90 },
    { feature: 'custom_domain', enabled: true, limit: 3 },
  ],
  enterprise: [
    { feature: 'agent_runs', enabled: true, limit: -1 },
    { feature: 'api_access', enabled: true, limit: -1 },
    { feature: 'plugins', enabled: true, limit: -1 },
    { feature: 'custom_models', enabled: true, limit: -1 },
    { feature: 'sso', enabled: true },
    { feature: 'priority_support', enabled: true },
    { feature: 'audit_logs', enabled: true, limit: -1 },
    { feature: 'custom_domain', enabled: true, limit: -1 },
  ],
};

// ---------------------------------------------------------------------------
// Subscription Service
// ---------------------------------------------------------------------------

export class SubscriptionService {
  private readonly subscriptions = new Map<string, Subscription>();
  private readonly tenantIndex = new Map<string, string>(); // tenantId → subscriptionId

  // ─── Subscription Lifecycle ───────────────────────────────────────────────

  createSubscription(options: {
    tenantId: string;
    userId: string;
    tier: SubscriptionTier;
    billingInterval?: BillingInterval;
    trialDays?: number;
    seats?: number;
    externalProviderId?: string;
  }): Subscription {
    if (this.tenantIndex.has(options.tenantId)) {
      throw new Error(`Tenant '${options.tenantId}' already has a subscription`);
    }

    const now = new Date();
    const periodEnd = new Date(now);
    if ((options.billingInterval ?? 'monthly') === 'yearly') {
      periodEnd.setFullYear(periodEnd.getFullYear() + 1);
    } else {
      periodEnd.setMonth(periodEnd.getMonth() + 1);
    }

    const trialDays = options.trialDays ?? 0;
    const trialEndsAt = trialDays > 0
      ? new Date(now.getTime() + trialDays * 24 * 60 * 60 * 1000).toISOString()
      : undefined;

    const tierEntitlements = TIER_ENTITLEMENTS[options.tier] ?? [];

    const subscription: Subscription = {
      id: `sub_${randomUUID().slice(0, 12)}`,
      tenantId: options.tenantId,
      userId: options.userId,
      tier: options.tier,
      status: trialDays > 0 ? 'trialing' : 'active',
      billingInterval: options.billingInterval ?? 'monthly',
      currentPeriodStart: now.toISOString(),
      currentPeriodEnd: periodEnd.toISOString(),
      cancelAtPeriodEnd: false,
      seats: options.seats ?? 1,
      maxSeats: this.getMaxSeats(options.tier),
      entitlements: tierEntitlements.map(e => ({ ...e })),
      paymentHistory: [],
      dunningState: { failedAttempts: 0, maxRetries: 4, status: 'none' },
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      metadata: {},
      ...(trialEndsAt ? { trialEndsAt } : {}),
      ...(options.externalProviderId ? { externalProviderId: options.externalProviderId } : {}),
    };

    this.subscriptions.set(subscription.id, subscription);
    this.tenantIndex.set(options.tenantId, subscription.id);

    log.info('Subscription created', {
      subscriptionId: subscription.id,
      tenantId: options.tenantId,
      tier: options.tier,
      status: subscription.status,
    });

    return subscription;
  }

  /**
   * Change plan (upgrade or downgrade).
   */
  changePlan(request: PlanChangeRequest): PlanChangeResult {
    const sub = this.getSubscriptionOrThrow(request.subscriptionId);
    const previousTier = sub.tier;
    const TIER_ORDER: SubscriptionTier[] = ['free', 'pro', 'team', 'enterprise'];

    if (request.newTier === sub.tier) {
      throw new Error(`Subscription is already on tier '${sub.tier}'`);
    }

    // Calculate proration
    const prorationAmountCents = this.calculateProration(sub, request.newTier, request.newInterval);

    // Apply changes
    sub.tier = request.newTier;
    sub.entitlements = (TIER_ENTITLEMENTS[request.newTier] ?? []).map(e => ({ ...e }));
    sub.maxSeats = this.getMaxSeats(request.newTier);

    if (request.newInterval) {
      sub.billingInterval = request.newInterval;
    }

    if (request.newSeats !== undefined) {
      sub.seats = Math.min(request.newSeats, sub.maxSeats > 0 ? sub.maxSeats : Infinity);
    }

    // If upgrading from free, activate immediately
    if (previousTier === 'free' && request.newTier !== 'free') {
      sub.status = 'active';
    }

    sub.updatedAt = new Date().toISOString();

    const isUpgrade = TIER_ORDER.indexOf(request.newTier) > TIER_ORDER.indexOf(previousTier);

    log.info(`Subscription ${isUpgrade ? 'upgraded' : 'downgraded'}`, {
      subscriptionId: sub.id,
      from: previousTier,
      to: request.newTier,
      prorationCents: prorationAmountCents,
    });

    return {
      subscription: sub,
      prorationAmountCents,
      previousTier,
      newTier: request.newTier,
      effectiveAt: request.immediate ? new Date().toISOString() : sub.currentPeriodEnd,
    };
  }

  /**
   * Cancel subscription (end of period or immediate).
   */
  cancelSubscription(subscriptionId: string, immediate: boolean = false): Subscription {
    const sub = this.getSubscriptionOrThrow(subscriptionId);

    sub.canceledAt = new Date().toISOString();
    sub.updatedAt = new Date().toISOString();

    if (immediate) {
      sub.status = 'canceled';
    } else {
      sub.cancelAtPeriodEnd = true;
    }

    log.info('Subscription canceled', { subscriptionId, immediate });
    return sub;
  }

  /**
   * Reactivate a canceled subscription.
   */
  reactivateSubscription(subscriptionId: string): Subscription {
    const sub = this.getSubscriptionOrThrow(subscriptionId);

    if (sub.status !== 'canceled' && !sub.cancelAtPeriodEnd) {
      throw new Error('Subscription is not canceled');
    }

    sub.status = 'active';
    sub.cancelAtPeriodEnd = false;
    delete sub.canceledAt;
    sub.updatedAt = new Date().toISOString();

    log.info('Subscription reactivated', { subscriptionId });
    return sub;
  }

  // ─── Entitlement Resolution ───────────────────────────────────────────────

  /**
   * Check if a feature is enabled for a tenant.
   */
  checkEntitlement(tenantId: string, feature: string): {
    allowed: boolean;
    limit?: number;
    currentUsage?: number;
    remaining?: number;
  } {
    const subId = this.tenantIndex.get(tenantId);
    if (!subId) return { allowed: false };

    const sub = this.subscriptions.get(subId);
    if (!sub || sub.status === 'canceled' || sub.status === 'expired') {
      return { allowed: false };
    }

    const entitlement = sub.entitlements.find(e => e.feature === feature);
    if (!entitlement || !entitlement.enabled) return { allowed: false };

    if (entitlement.limit === undefined || entitlement.limit < 0) {
      return { allowed: true, limit: -1 };
    }

    const currentUsage = entitlement.currentUsage ?? 0;
    const remaining = Math.max(0, entitlement.limit - currentUsage);

    return {
      allowed: remaining > 0,
      limit: entitlement.limit,
      currentUsage,
      remaining,
    };
  }

  /**
   * Record usage against an entitlement.
   */
  recordUsage(tenantId: string, feature: string, amount: number = 1): void {
    const subId = this.tenantIndex.get(tenantId);
    if (!subId) return;

    const sub = this.subscriptions.get(subId);
    if (!sub) return;

    const entitlement = sub.entitlements.find(e => e.feature === feature);
    if (entitlement && entitlement.currentUsage !== undefined) {
      entitlement.currentUsage += amount;
    }
  }

  /**
   * Reset period-based usage counters.
   */
  resetPeriodUsage(resetPeriod: 'daily' | 'monthly'): number {
    let resetCount = 0;
    for (const sub of this.subscriptions.values()) {
      for (const entitlement of sub.entitlements) {
        if (entitlement.resetPeriod === resetPeriod && entitlement.currentUsage !== undefined) {
          entitlement.currentUsage = 0;
          resetCount++;
        }
      }
    }
    log.info(`Usage counters reset for period '${resetPeriod}'`, { resetCount });
    return resetCount;
  }

  // ─── Payment & Dunning ────────────────────────────────────────────────────

  recordPayment(subscriptionId: string, payment: Omit<PaymentRecord, 'id' | 'subscriptionId' | 'createdAt'>): PaymentRecord {
    const sub = this.getSubscriptionOrThrow(subscriptionId);

    const record: PaymentRecord = {
      ...payment,
      id: `pay_${randomUUID().slice(0, 8)}`,
      subscriptionId,
      createdAt: new Date().toISOString(),
    };

    sub.paymentHistory.push(record);

    if (payment.status === 'succeeded') {
      if (sub.status === 'past_due' || sub.status === 'grace_period') {
        sub.status = 'active';
        sub.dunningState = { failedAttempts: 0, maxRetries: 4, status: 'none' };
      }
    } else if (payment.status === 'failed') {
      sub.dunningState.failedAttempts++;
      sub.dunningState.lastAttemptAt = new Date().toISOString();

      if (sub.dunningState.failedAttempts >= sub.dunningState.maxRetries) {
        sub.dunningState.status = 'exhausted';
        sub.status = 'past_due';
        sub.gracePeriodEndsAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString(); // 14-day grace
      } else {
        sub.dunningState.status = 'retrying';
        // Exponential backoff: 1 day, 3 days, 7 days, 14 days
        const retryDelayDays = [1, 3, 7, 14][Math.min(sub.dunningState.failedAttempts - 1, 3)]!;
        sub.dunningState.nextRetryAt = new Date(Date.now() + retryDelayDays * 24 * 60 * 60 * 1000).toISOString();
      }
    }

    sub.updatedAt = new Date().toISOString();

    log.info('Payment recorded', { subscriptionId, paymentId: record.id, status: payment.status });
    return record;
  }

  // ─── Analytics ────────────────────────────────────────────────────────────

  computeAnalytics(): SubscriptionAnalytics {
    const byTier: Record<SubscriptionTier, number> = { free: 0, pro: 0, team: 0, enterprise: 0 };
    const byStatus: Record<SubscriptionStatus, number> = {
      trialing: 0, active: 0, past_due: 0, grace_period: 0, canceled: 0, expired: 0,
    };

    let mrr = 0;
    let trialCount = 0;
    let convertedTrials = 0;

    for (const sub of this.subscriptions.values()) {
      byTier[sub.tier]++;
      byStatus[sub.status]++;

      if (sub.status === 'active') {
        const price = TIER_PRICING[sub.tier][sub.billingInterval];
        mrr += sub.billingInterval === 'yearly' ? Math.round(price / 12) : price;
        mrr *= sub.seats; // Per-seat pricing
      }

      if (sub.trialEndsAt) {
        trialCount++;
        if (sub.status === 'active') convertedTrials++;
      }
    }

    const totalPaying = byStatus.active + byStatus.past_due;
    const totalSubs = this.subscriptions.size;

    return {
      totalSubscriptions: totalSubs,
      byTier,
      byStatus,
      mrr,
      arr: mrr * 12,
      trialConversionRate: trialCount > 0 ? Math.round((convertedTrials / trialCount) * 100) / 100 : 0,
      churnRate: totalSubs > 0 ? Math.round(((byStatus.canceled + byStatus.expired) / totalSubs) * 100) / 100 : 0,
      averageRevenuePerUser: totalPaying > 0 ? Math.round(mrr / totalPaying) : 0,
      computedAt: new Date().toISOString(),
    };
  }

  // ─── Upgrade Recommendations ──────────────────────────────────────────────

  recommendUpgrade(tenantId: string): UpgradeRecommendation | null {
    const subId = this.tenantIndex.get(tenantId);
    if (!subId) return null;

    const sub = this.subscriptions.get(subId);
    if (!sub) return null;

    const reasons: string[] = [];
    const featureGains: string[] = [];
    const TIER_ORDER: SubscriptionTier[] = ['free', 'pro', 'team', 'enterprise'];
    const currentIdx = TIER_ORDER.indexOf(sub.tier);

    if (currentIdx >= TIER_ORDER.length - 1) return null; // Already enterprise

    // Check usage against limits
    for (const ent of sub.entitlements) {
      if (ent.limit !== undefined && ent.limit > 0 && ent.currentUsage !== undefined) {
        const utilizationPct = (ent.currentUsage / ent.limit) * 100;
        if (utilizationPct > 80) {
          reasons.push(`${ent.feature} usage at ${Math.round(utilizationPct)}% of limit`);
        }
      }
      if (!ent.enabled) {
        featureGains.push(ent.feature);
      }
    }

    if (reasons.length === 0) return null;

    const nextTier = TIER_ORDER[currentIdx + 1]!;
    return {
      currentTier: sub.tier,
      recommendedTier: nextTier,
      reasons,
      featureGains: featureGains.slice(0, 5),
    };
  }

  // ─── Query ────────────────────────────────────────────────────────────────

  getSubscription(subscriptionId: string): Subscription | undefined {
    return this.subscriptions.get(subscriptionId);
  }

  getSubscriptionByTenant(tenantId: string): Subscription | undefined {
    const subId = this.tenantIndex.get(tenantId);
    return subId ? this.subscriptions.get(subId) : undefined;
  }

  listSubscriptions(filter?: { tier?: SubscriptionTier; status?: SubscriptionStatus }): Subscription[] {
    let result = [...this.subscriptions.values()];
    if (filter?.tier) result = result.filter(s => s.tier === filter.tier);
    if (filter?.status) result = result.filter(s => s.status === filter.status);
    return result;
  }

  // ─── Internals ────────────────────────────────────────────────────────────

  private getSubscriptionOrThrow(subscriptionId: string): Subscription {
    const sub = this.subscriptions.get(subscriptionId);
    if (!sub) throw new Error(`Subscription '${subscriptionId}' not found`);
    return sub;
  }

  private calculateProration(sub: Subscription, newTier: SubscriptionTier, newInterval?: BillingInterval): number {
    const now = Date.now();
    const periodStart = new Date(sub.currentPeriodStart).getTime();
    const periodEnd = new Date(sub.currentPeriodEnd).getTime();
    const totalMs = periodEnd - periodStart;
    const elapsed = now - periodStart;
    const remainingRatio = Math.max(0, 1 - elapsed / totalMs);

    const currentPrice = TIER_PRICING[sub.tier][sub.billingInterval] * sub.seats;
    const newPrice = TIER_PRICING[newTier][newInterval ?? sub.billingInterval] * sub.seats;

    const credit = Math.round(currentPrice * remainingRatio);
    const charge = Math.round(newPrice * remainingRatio);

    return charge - credit;
  }

  private getMaxSeats(tier: SubscriptionTier): number {
    return { free: 1, pro: 1, team: 25, enterprise: -1 }[tier];
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: SubscriptionService | null = null;

export function getSubscriptionService(): SubscriptionService {
  if (!_instance) _instance = new SubscriptionService();
  return _instance;
}

export function resetSubscriptionService(): void {
  _instance = null;
}
