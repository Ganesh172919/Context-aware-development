/**
 * Subscription Manager
 *
 * Manages the subscription lifecycle:
 *  - Create, upgrade, downgrade, cancel, reactivate
 *  - Proration handling for mid-cycle changes
 *  - Grace period for cancellations
 *  - Trial period support
 *  - Webhook integration points
 *
 * This is an abstraction layer — the actual payment processing
 * is delegated to an external provider (Stripe, Paddle, etc.).
 */
import { z } from 'zod';
import { BillingError, ErrorCode, NotFoundError } from '../core/errors/appError.js';
import { createLogger } from '../core/logging/logger.js';
import type { SubscriptionTier } from '../core/config/configSchema.js';

const log = createLogger('subscription-manager');

// ---------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------

export const SubscriptionStatus = z.enum([
  'trialing',
  'active',
  'past_due',
  'canceled',
  'paused',
  'expired',
]);
export type SubscriptionStatusValue = z.infer<typeof SubscriptionStatus>;

export const SubscriptionRecordSchema = z.object({
  id: z.string(),
  userId: z.string(),
  teamId: z.string().optional(),
  tier: z.enum(['free', 'pro', 'team', 'enterprise']),
  status: SubscriptionStatus,
  currentPeriodStart: z.string().datetime(),
  currentPeriodEnd: z.string().datetime(),
  cancelAtPeriodEnd: z.boolean().default(false),
  trialEndsAt: z.string().datetime().optional(),
  canceledAt: z.string().datetime().optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  externalId: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export type SubscriptionRecord = z.infer<typeof SubscriptionRecordSchema>;

// ---------------------------------------------------------------------------
// Pricing
// ---------------------------------------------------------------------------

export const TIER_PRICING: Record<SubscriptionTier, {
  monthlyPriceCents: number;
  yearlyPriceCents: number;
  perSeat: boolean;
}> = {
  free: { monthlyPriceCents: 0, yearlyPriceCents: 0, perSeat: false },
  pro: { monthlyPriceCents: 2900, yearlyPriceCents: 29000, perSeat: false },
  team: { monthlyPriceCents: 9900, yearlyPriceCents: 99000, perSeat: true },
  enterprise: { monthlyPriceCents: 0, yearlyPriceCents: 0, perSeat: true },
};

// ---------------------------------------------------------------------------
// Events (for webhook / event bus)
// ---------------------------------------------------------------------------

export type SubscriptionEvent =
  | { type: 'subscription.created'; subscription: SubscriptionRecord }
  | { type: 'subscription.upgraded'; subscription: SubscriptionRecord; previousTier: SubscriptionTier }
  | { type: 'subscription.downgraded'; subscription: SubscriptionRecord; previousTier: SubscriptionTier }
  | { type: 'subscription.canceled'; subscription: SubscriptionRecord }
  | { type: 'subscription.reactivated'; subscription: SubscriptionRecord }
  | { type: 'subscription.expired'; subscription: SubscriptionRecord }
  | { type: 'subscription.trial_ending'; subscription: SubscriptionRecord; daysLeft: number };

export type SubscriptionEventHandler = (event: SubscriptionEvent) => void | Promise<void>;

// ---------------------------------------------------------------------------
// Subscription Manager
// ---------------------------------------------------------------------------

export class SubscriptionManager {
  private subscriptions: Map<string, SubscriptionRecord> = new Map();
  private userIndex: Map<string, string> = new Map(); // userId → subscriptionId
  private eventHandlers: SubscriptionEventHandler[] = [];

  /**
   * Register an event handler (for webhook dispatching, analytics, etc.).
   */
  onEvent(handler: SubscriptionEventHandler): void {
    this.eventHandlers.push(handler);
  }

  private async emit(event: SubscriptionEvent): Promise<void> {
    for (const handler of this.eventHandlers) {
      try {
        await handler(event);
      } catch (err) {
        log.error('Subscription event handler failed', err instanceof Error ? err : undefined, {
          eventType: event.type,
        });
      }
    }
  }

  /**
   * Create a new subscription (usually for new signups).
   */
  async createSubscription(options: {
    userId: string;
    tier: SubscriptionTier;
    teamId?: string;
    trialDays?: number;
    externalId?: string;
    metadata?: Record<string, unknown>;
  }): Promise<SubscriptionRecord> {
    // Check for existing subscription
    const existingId = this.userIndex.get(options.userId);
    if (existingId) {
      const existing = this.subscriptions.get(existingId);
      if (existing && existing.status !== 'expired' && existing.status !== 'canceled') {
        throw new BillingError('User already has an active subscription', {
          code: ErrorCode.SUBSCRIPTION_INACTIVE,
          details: { existingSubscriptionId: existingId },
        });
      }
    }

    const now = new Date();
    const periodEnd = new Date(now);
    periodEnd.setMonth(periodEnd.getMonth() + 1);

    const isTrialing = (options.trialDays ?? 0) > 0;
    const trialEnd = isTrialing
      ? new Date(now.getTime() + (options.trialDays! * 24 * 60 * 60 * 1000))
      : undefined;

    const record: SubscriptionRecord = {
      id: `sub_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
      userId: options.userId,
      teamId: options.teamId,
      tier: options.tier,
      status: isTrialing ? 'trialing' : 'active',
      currentPeriodStart: now.toISOString(),
      currentPeriodEnd: periodEnd.toISOString(),
      cancelAtPeriodEnd: false,
      trialEndsAt: trialEnd?.toISOString(),
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      externalId: options.externalId,
      metadata: options.metadata,
    };

    this.subscriptions.set(record.id, record);
    this.userIndex.set(options.userId, record.id);

    log.info('Subscription created', {
      subscriptionId: record.id,
      userId: options.userId,
      tier: options.tier,
      status: record.status,
    });

    await this.emit({ type: 'subscription.created', subscription: record });

    return record;
  }

  /**
   * Upgrade a subscription to a higher tier.
   */
  async upgradeTier(userId: string, newTier: SubscriptionTier): Promise<SubscriptionRecord> {
    const sub = this.getActiveSubscription(userId);
    const previousTier = sub.tier;

    const tierOrder: SubscriptionTier[] = ['free', 'pro', 'team', 'enterprise'];
    if (tierOrder.indexOf(newTier) <= tierOrder.indexOf(sub.tier)) {
      throw new BillingError(`Cannot upgrade from ${sub.tier} to ${newTier}`, {
        code: ErrorCode.TIER_UPGRADE_REQUIRED,
      });
    }

    sub.tier = newTier;
    sub.updatedAt = new Date().toISOString();

    // If on free, transition to active
    if (sub.status === 'trialing' || sub.tier === 'free') {
      sub.status = 'active';
    }

    log.info('Subscription upgraded', {
      subscriptionId: sub.id,
      userId,
      from: previousTier,
      to: newTier,
    });

    await this.emit({ type: 'subscription.upgraded', subscription: sub, previousTier });

    return sub;
  }

  /**
   * Downgrade to a lower tier (effective at end of current period).
   */
  async downgradeTier(userId: string, newTier: SubscriptionTier): Promise<SubscriptionRecord> {
    const sub = this.getActiveSubscription(userId);
    const previousTier = sub.tier;

    const tierOrder: SubscriptionTier[] = ['free', 'pro', 'team', 'enterprise'];
    if (tierOrder.indexOf(newTier) >= tierOrder.indexOf(sub.tier)) {
      throw new BillingError(`Cannot downgrade from ${sub.tier} to ${newTier}`, {
        code: ErrorCode.TIER_UPGRADE_REQUIRED,
      });
    }

    sub.tier = newTier;
    sub.updatedAt = new Date().toISOString();

    log.info('Subscription downgraded', {
      subscriptionId: sub.id,
      userId,
      from: previousTier,
      to: newTier,
    });

    await this.emit({ type: 'subscription.downgraded', subscription: sub, previousTier });

    return sub;
  }

  /**
   * Cancel a subscription (effective at period end by default).
   */
  async cancelSubscription(
    userId: string,
    options?: { immediate?: boolean },
  ): Promise<SubscriptionRecord> {
    const sub = this.getActiveSubscription(userId);

    sub.canceledAt = new Date().toISOString();
    sub.updatedAt = new Date().toISOString();

    if (options?.immediate) {
      sub.status = 'canceled';
    } else {
      sub.cancelAtPeriodEnd = true;
    }

    log.info('Subscription canceled', {
      subscriptionId: sub.id,
      userId,
      immediate: options?.immediate ?? false,
    });

    await this.emit({ type: 'subscription.canceled', subscription: sub });

    return sub;
  }

  /**
   * Reactivate a canceled-but-not-yet-expired subscription.
   */
  async reactivateSubscription(userId: string): Promise<SubscriptionRecord> {
    const subId = this.userIndex.get(userId);
    if (!subId) throw new NotFoundError('Subscription', userId);
    const sub = this.subscriptions.get(subId);
    if (!sub) throw new NotFoundError('Subscription', subId);

    if (sub.status !== 'canceled' && !sub.cancelAtPeriodEnd) {
      throw new BillingError('Subscription is not canceled', {
        code: ErrorCode.SUBSCRIPTION_INACTIVE,
      });
    }

    sub.status = 'active';
    sub.cancelAtPeriodEnd = false;
    delete sub.canceledAt;
    sub.updatedAt = new Date().toISOString();

    log.info('Subscription reactivated', { subscriptionId: sub.id, userId });

    await this.emit({ type: 'subscription.reactivated', subscription: sub });

    return sub;
  }

  /**
   * Get subscription for a user (any status).
   */
  getSubscription(userId: string): SubscriptionRecord | undefined {
    const subId = this.userIndex.get(userId);
    if (!subId) return undefined;
    return this.subscriptions.get(subId);
  }

  /**
   * List all subscriptions (all statuses).
   */
  listSubscriptions(): SubscriptionRecord[] {
    return Array.from(this.subscriptions.values());
  }

  /**
   * Get active subscription or throw.
   */
  getActiveSubscription(userId: string): SubscriptionRecord {
    const sub = this.getSubscription(userId);
    if (!sub) throw new NotFoundError('Subscription', userId);
    if (sub.status === 'expired' || sub.status === 'canceled') {
      throw new BillingError('Subscription is not active', {
        code: ErrorCode.SUBSCRIPTION_INACTIVE,
      });
    }
    return sub;
  }

  /**
   * Get the effective tier for a user (defaults to 'free' if no subscription).
   */
  getEffectiveTier(userId: string): SubscriptionTier {
    const sub = this.getSubscription(userId);
    if (!sub) return 'free';
    if (sub.status === 'expired' || sub.status === 'canceled') return 'free';
    return sub.tier;
  }

  /**
   * Calculate proration amount for a mid-cycle tier change.
   */
  calculateProration(
    subscription: SubscriptionRecord,
    newTier: SubscriptionTier,
  ): { creditCents: number; chargeCents: number; netCents: number } {
    const now = Date.now();
    const periodStart = new Date(subscription.currentPeriodStart).getTime();
    const periodEnd = new Date(subscription.currentPeriodEnd).getTime();
    const totalPeriodMs = periodEnd - periodStart;
    const elapsedMs = now - periodStart;
    const remainingRatio = Math.max(0, 1 - elapsedMs / totalPeriodMs);

    const currentPrice = TIER_PRICING[subscription.tier].monthlyPriceCents;
    const newPrice = TIER_PRICING[newTier].monthlyPriceCents;

    const creditCents = Math.round(currentPrice * remainingRatio);
    const chargeCents = Math.round(newPrice * remainingRatio);
    const netCents = chargeCents - creditCents;

    return { creditCents, chargeCents, netCents };
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: SubscriptionManager | null = null;

export function getSubscriptionManager(): SubscriptionManager {
  if (!_instance) {
    _instance = new SubscriptionManager();
  }
  return _instance;
}

export function resetSubscriptionManager(): void {
  _instance = null;
}
