import { createLogger } from '../core/logging/logger.js';

const log = createLogger('api-monetization');

export type PricingModel = 'per_unit' | 'tiered' | 'graduated';

export interface PricingTier {
  from: number;
  to: number;
  /** Price per unit, in cents (may be fractional). */
  unitPriceCents: number;
  /** Flat fee applied when this tier is used, in cents. */
  flatFeeCents: number;
}

export interface MonetizedResource {
  id: string;
  name: string;
  unit: string;
  pricingModel: PricingModel;
  basePriceCents: number;
  tiers: PricingTier[];
  includedInPlan: number;
  overageEnabled: boolean;
  overagePriceCents: number;
}

export interface UsageEvent {
  id: string;
  tenantId: string;
  resourceId: string;
  units: number;
  occurredAt: string;
  metadata: Record<string, unknown>;
}

export interface ResourceUsageSummary {
  resourceId: string;
  name: string;
  unit: string;
  unitsUsed: number;
  includedUnits: number;
  overageUnits: number;
  costCents: number;
}

export interface TenantUsageSummary {
  tenantId: string;
  period: string;
  resources: ResourceUsageSummary[];
  totalCostCents: number;
  totalUnits: number;
}

export interface RevenueAnalytics {
  period: string;
  totalRevenueCents: number;
  tenants: number;
  revenueByResource: Record<string, number>;
}

export interface ForecastReport {
  tenantId: string;
  period: string;
  projectedTotalCostCents: number;
  projectedByResource: Record<string, number>;
  basis: { minutesObserved: number; generatedAt: string };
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

function inPeriod(iso: string, period: string): boolean {
  // Period format: YYYY-MM
  return iso.slice(0, 7) === period;
}

function clampUnits(units: number): number {
  if (!Number.isFinite(units)) return 0;
  return Math.max(0, Math.floor(units));
}

function computeTieredCost(units: number, tiers: PricingTier[]): number {
  if (units <= 0) return 0;
  const sorted = [...tiers].sort((a, b) => a.from - b.from);
  for (const tier of sorted) {
    if (units >= tier.from && units <= tier.to) {
      return tier.flatFeeCents + units * tier.unitPriceCents;
    }
  }
  // If tiers are missing Infinity, fall back to last tier
  const last = sorted[sorted.length - 1];
  if (!last) return 0;
  return last.flatFeeCents + units * last.unitPriceCents;
}

function computeGraduatedCost(units: number, tiers: PricingTier[]): number {
  if (units <= 0) return 0;
  const sorted = [...tiers].sort((a, b) => a.from - b.from);
  let remaining = units;
  let cost = 0;

  for (const tier of sorted) {
    if (remaining <= 0) break;
    const tierFrom = Math.max(0, tier.from);
    const tierTo = Math.max(tierFrom, tier.to);
    const tierWidth = tierTo === Infinity ? remaining : Math.max(0, tierTo - tierFrom + 1);

    const use = Math.min(remaining, tierWidth);
    if (use > 0) {
      cost += tier.flatFeeCents + use * tier.unitPriceCents;
      remaining -= use;
    }
  }

  if (remaining > 0) {
    const last = sorted[sorted.length - 1];
    if (last) cost += remaining * last.unitPriceCents;
  }

  return cost;
}

function computeResourceCost(resource: MonetizedResource, unitsUsed: number): number {
  const units = clampUnits(unitsUsed);
  const included = clampUnits(resource.includedInPlan);
  const billable = Math.max(0, units - included);

  if (billable === 0) return 0;

  if (!resource.overageEnabled) return 0;

  switch (resource.pricingModel) {
    case 'per_unit':
      return billable * resource.basePriceCents;
    case 'tiered':
      return computeTieredCost(billable, resource.tiers);
    case 'graduated':
      return computeGraduatedCost(billable, resource.tiers);
    default:
      return billable * resource.overagePriceCents;
  }
}

export class ApiMonetizationPipeline {
  private resources = new Map<string, MonetizedResource>();
  private usage: UsageEvent[] = [];

  defineResource(resource: MonetizedResource): void {
    this.resources.set(resource.id, resource);
    log.info('Monetized resource defined', { id: resource.id, model: resource.pricingModel });
  }

  getResource(id: string): MonetizedResource | undefined {
    return this.resources.get(id);
  }

  listResources(): MonetizedResource[] {
    return [...this.resources.values()];
  }

  recordUsage(
    tenantId: string,
    resourceId: string,
    units: number,
    metadata: Record<string, unknown> = {},
  ): UsageEvent {
    const resource = this.resources.get(resourceId);
    if (!resource) {
      throw new Error(`Unknown monetized resource: ${resourceId}`);
    }

    const event: UsageEvent = {
      id: `ue_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      tenantId,
      resourceId,
      units: clampUnits(units),
      occurredAt: new Date().toISOString(),
      metadata,
    };
    this.usage.push(event);
    if (this.usage.length > 200_000) this.usage = this.usage.slice(-150_000);
    return event;
  }

  getUsageSummary(tenantId: string, period?: string): TenantUsageSummary {
    const bucket = normalizePeriod(period);
    const events = this.usage.filter((e) => e.tenantId === tenantId && inPeriod(e.occurredAt, bucket));

    const byResource = new Map<string, number>();
    for (const e of events) {
      byResource.set(e.resourceId, (byResource.get(e.resourceId) ?? 0) + e.units);
    }

    const resources: ResourceUsageSummary[] = [];
    let totalCost = 0;
    let totalUnits = 0;

    for (const [resourceId, unitsUsed] of byResource.entries()) {
      const resource = this.resources.get(resourceId);
      if (!resource) continue;
      const includedUnits = clampUnits(resource.includedInPlan);
      const overageUnits = Math.max(0, clampUnits(unitsUsed) - includedUnits);
      const costCents = computeResourceCost(resource, unitsUsed);
      resources.push({
        resourceId,
        name: resource.name,
        unit: resource.unit,
        unitsUsed: clampUnits(unitsUsed),
        includedUnits,
        overageUnits,
        costCents: Math.round(costCents * 100) / 100,
      });
      totalUnits += clampUnits(unitsUsed);
      totalCost += costCents;
    }

    resources.sort((a, b) => b.costCents - a.costCents);

    return {
      tenantId,
      period: bucket,
      resources,
      totalCostCents: Math.round(totalCost * 100) / 100,
      totalUnits,
    };
  }

  getRevenueAnalytics(period?: string): RevenueAnalytics {
    const bucket = normalizePeriod(period);
    const tenantIds = new Set<string>();
    const revenueByResource: Record<string, number> = {};
    let totalRevenue = 0;

    const usageByTenant: Record<string, Record<string, number>> = {};
    for (const e of this.usage) {
      if (!inPeriod(e.occurredAt, bucket)) continue;
      tenantIds.add(e.tenantId);
      usageByTenant[e.tenantId] ??= {};
      usageByTenant[e.tenantId]![e.resourceId] = (usageByTenant[e.tenantId]![e.resourceId] ?? 0) + e.units;
    }

    for (const tenantId of Object.keys(usageByTenant)) {
      const perResource = usageByTenant[tenantId]!;
      for (const [resourceId, units] of Object.entries(perResource)) {
        const resource = this.resources.get(resourceId);
        if (!resource) continue;
        const cost = computeResourceCost(resource, units);
        revenueByResource[resourceId] = (revenueByResource[resourceId] ?? 0) + cost;
        totalRevenue += cost;
      }
    }

    return {
      period: bucket,
      totalRevenueCents: Math.round(totalRevenue * 100) / 100,
      tenants: tenantIds.size,
      revenueByResource: Object.fromEntries(
        Object.entries(revenueByResource).map(([k, v]) => [k, Math.round(v * 100) / 100]),
      ),
    };
  }

  forecast(tenantId: string, period?: string): ForecastReport {
    const bucket = normalizePeriod(period);
    const now = new Date();
    const startOfMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0));
    const minutesObserved = Math.max(1, Math.floor((Date.now() - startOfMonth.getTime()) / 60000));

    const summary = this.getUsageSummary(tenantId, bucket);
    const totalSoFar = summary.totalCostCents;

    const minutesInMonth = (() => {
      const nextMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0));
      return Math.max(1, Math.floor((nextMonth.getTime() - startOfMonth.getTime()) / 60000));
    })();

    const factor = minutesInMonth / minutesObserved;
    const projectedByResource: Record<string, number> = {};
    for (const r of summary.resources) {
      projectedByResource[r.resourceId] = Math.round((r.costCents * factor) * 100) / 100;
    }

    return {
      tenantId,
      period: bucket,
      projectedTotalCostCents: Math.round((totalSoFar * factor) * 100) / 100,
      projectedByResource,
      basis: { minutesObserved, generatedAt: new Date().toISOString() },
    };
  }
}

let _pipeline: ApiMonetizationPipeline | null = null;
export function getApiMonetizationPipeline(): ApiMonetizationPipeline {
  if (!_pipeline) _pipeline = new ApiMonetizationPipeline();
  return _pipeline;
}

export function resetApiMonetizationPipeline(): void {
  _pipeline = null;
}

