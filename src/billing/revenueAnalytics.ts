import { createLogger } from '../core/logging/logger.js';
import { getUsageBasedPricingEngine } from './usageBasedPricingEngine.js';
import { getBillingOrchestrator } from './billingOrchestrator.js';

const log = createLogger('revenue-analytics');

export interface RevenueAnalyticsSnapshot {
  period: string;
  subscriptionMrrCents: number;
  usageRevenueCents: number;
  totalRevenueCents: number;
  computedAt: string;
}

export class RevenueAnalyticsEngine {
  snapshot(period?: string): RevenueAnalyticsSnapshot {
    const subscription = getBillingOrchestrator().getRevenueSnapshot(period);
    const usage = getUsageBasedPricingEngine().getRevenueAnalytics(period);

    const subscriptionMrrCents = subscription.mrrCents;
    const usageRevenueCents = usage.totalRevenueCents;
    const totalRevenueCents = Math.round((subscriptionMrrCents + usageRevenueCents) * 100) / 100;

    const snap: RevenueAnalyticsSnapshot = {
      period: subscription.period,
      subscriptionMrrCents,
      usageRevenueCents,
      totalRevenueCents,
      computedAt: new Date().toISOString(),
    };

    log.debug('revenue.snapshot', { period: snap.period, totalRevenueCents: snap.totalRevenueCents });
    return snap;
  }
}

let _engine: RevenueAnalyticsEngine | null = null;

export function getRevenueAnalytics(): RevenueAnalyticsEngine {
  if (!_engine) _engine = new RevenueAnalyticsEngine();
  return _engine;
}

export function resetRevenueAnalytics(): void {
  _engine = null;
}

