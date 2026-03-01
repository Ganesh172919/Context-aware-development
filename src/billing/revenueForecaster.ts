import { createLogger } from '../core/logging/logger.js';
import { getApiMonetizationPipeline, type ForecastReport } from './apiMonetization.js';
import { getSubscriptionManager, TIER_PRICING } from './subscriptionManager.js';
import type { SubscriptionTier } from '../core/config/configSchema.js';

const log = createLogger('revenue-forecaster');

export interface RevenueForecast {
  period: string;
  projectedBaseMrrCents: number;
  projectedUsageRevenueCents: number;
  projectedTotalRevenueCents: number;
  computedAt: string;
  byTenant: Array<{
    tenantId: string;
    tier: SubscriptionTier;
    baseMrrCents: number;
    usage: ForecastReport;
    projectedTotalCents: number;
  }>;
}

function normalizePeriod(period?: string): string {
  if (!period || period === 'current') {
    const now = new Date();
    const yyyy = now.getUTCFullYear();
    const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
    return `${yyyy}-${mm}`;
  }
  return period;
}

export class RevenueForecaster {
  forecastOrg(tenantId: string, tier: SubscriptionTier, period?: string): { baseMrrCents: number; usage: ForecastReport; projectedTotalCents: number } {
    const bucket = normalizePeriod(period);
    const baseMrrCents = TIER_PRICING[tier].monthlyPriceCents;
    const usage = getApiMonetizationPipeline().forecast(tenantId, bucket);
    const projectedTotalCents = Math.round((baseMrrCents + usage.projectedTotalCostCents) * 100) / 100;
    return { baseMrrCents, usage, projectedTotalCents };
  }

  forecast(period?: string): RevenueForecast {
    const bucket = normalizePeriod(period);
    const subs = getSubscriptionManager().listSubscriptions();

    const byTenant: RevenueForecast['byTenant'] = [];
    let projectedBaseMrrCents = 0;
    let projectedUsageRevenueCents = 0;

    for (const s of subs) {
      if (s.status === 'canceled' || s.status === 'expired') continue;
      const tier = s.tier;
      const baseMrrCents = TIER_PRICING[tier].monthlyPriceCents;
      const usage = getApiMonetizationPipeline().forecast(s.userId, bucket);
      projectedBaseMrrCents += baseMrrCents;
      projectedUsageRevenueCents += usage.projectedTotalCostCents;
      byTenant.push({
        tenantId: s.userId,
        tier,
        baseMrrCents,
        usage,
        projectedTotalCents: Math.round((baseMrrCents + usage.projectedTotalCostCents) * 100) / 100,
      });
    }

    const projectedTotalRevenueCents = Math.round((projectedBaseMrrCents + projectedUsageRevenueCents) * 100) / 100;
    const out: RevenueForecast = {
      period: bucket,
      projectedBaseMrrCents: Math.round(projectedBaseMrrCents * 100) / 100,
      projectedUsageRevenueCents: Math.round(projectedUsageRevenueCents * 100) / 100,
      projectedTotalRevenueCents,
      computedAt: new Date().toISOString(),
      byTenant,
    };

    log.debug('revenue.forecast', { period: bucket, projectedTotalRevenueCents: out.projectedTotalRevenueCents });
    return out;
  }
}

let _forecaster: RevenueForecaster | null = null;

export function getRevenueForecaster(): RevenueForecaster {
  if (!_forecaster) _forecaster = new RevenueForecaster();
  return _forecaster;
}

export function resetRevenueForecaster(): void {
  _forecaster = null;
}

