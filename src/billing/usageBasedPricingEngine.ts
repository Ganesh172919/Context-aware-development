import { createLogger } from '../core/logging/logger.js';
import {
  getApiMonetizationPipeline,
  type MonetizedResource,
  type UsageEvent,
  type TenantUsageSummary,
  type RevenueAnalytics,
  type ForecastReport,
} from './apiMonetization.js';

const log = createLogger('usage-pricing');

export class UsageBasedPricingEngine {
  defineResource(resource: MonetizedResource): void {
    getApiMonetizationPipeline().defineResource(resource);
  }

  recordUsage(
    tenantId: string,
    resourceId: string,
    units: number,
    metadata: Record<string, unknown> = {},
  ): UsageEvent {
    return getApiMonetizationPipeline().recordUsage(tenantId, resourceId, units, metadata);
  }

  getUsageSummary(tenantId: string, period?: string): TenantUsageSummary {
    return getApiMonetizationPipeline().getUsageSummary(tenantId, period);
  }

  getRevenueAnalytics(period?: string): RevenueAnalytics {
    return getApiMonetizationPipeline().getRevenueAnalytics(period);
  }

  forecastTenant(tenantId: string, period?: string): ForecastReport {
    return getApiMonetizationPipeline().forecast(tenantId, period);
  }

  listResources(): MonetizedResource[] {
    return getApiMonetizationPipeline().listResources();
  }
}

let _engine: UsageBasedPricingEngine | null = null;

export function getUsageBasedPricingEngine(): UsageBasedPricingEngine {
  if (!_engine) {
    _engine = new UsageBasedPricingEngine();
    log.debug('usage_pricing.init');
  }
  return _engine;
}

export function resetUsageBasedPricingEngine(): void {
  _engine = null;
}

