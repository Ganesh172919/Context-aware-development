import { createLogger } from '../core/logging/logger.js';
import { getTenantIsolationEngine } from '../core/tenant/tenantIsolation.js';
import { getApiMonetizationPipeline } from './apiMonetization.js';

const log = createLogger('revenue-dashboard');

export interface RevenueSnapshot {
  id: string;
  period: string;
  takenAt: string;
  totalRevenueCents: number;
  activeTenants: number;
  revenueByResource: Record<string, number>;
}

export interface RevenueDashboard {
  period: string;
  totalRevenueCents: number;
  mrrCents: number;
  arrCents: number;
  arpaCents: number;
  activeTenants: number;
  churnRate: number;
  revenueByResource: Record<string, number>;
  latestSnapshotAt?: string;
}

export interface CohortReport {
  cohortKey: string;
  tenants: number;
  active: number;
  inactive: number;
  activityRate: number;
}

export interface ChurnReport {
  totalTenants: number;
  churnedTenants: number;
  churnRate: number;
  churnedIds: string[];
}

function currentPeriod(): string {
  const now = new Date();
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `${yyyy}-${mm}`;
}

export class RevenueDashboardEngine {
  private snapshots: RevenueSnapshot[] = [];

  takeSnapshot(period?: string): RevenueSnapshot {
    const bucket = period ?? currentPeriod();
    const monetization = getApiMonetizationPipeline();
    const revenue = monetization.getRevenueAnalytics(bucket);

    const tenants = getTenantIsolationEngine().listTenants();
    const activeTenants = tenants.filter((t) => t.status === 'active').length;

    const snap: RevenueSnapshot = {
      id: `rev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      period: bucket,
      takenAt: new Date().toISOString(),
      totalRevenueCents: revenue.totalRevenueCents,
      activeTenants,
      revenueByResource: revenue.revenueByResource,
    };

    this.snapshots.push(snap);
    if (this.snapshots.length > 2000) this.snapshots = this.snapshots.slice(-1500);
    log.info('Revenue snapshot taken', { period: bucket, totalRevenueCents: snap.totalRevenueCents });
    return snap;
  }

  getDashboard(period?: string): RevenueDashboard {
    const bucket = period ?? currentPeriod();
    const monetization = getApiMonetizationPipeline();
    const revenue = monetization.getRevenueAnalytics(bucket);
    const tenants = getTenantIsolationEngine().listTenants();

    const activeTenants = tenants.filter((t) => t.status === 'active');
    const mrrCents = revenue.totalRevenueCents;
    const arrCents = mrrCents * 12;
    const arpaCents = activeTenants.length > 0 ? mrrCents / activeTenants.length : 0;

    const churn = this.analyzeChurn();
    const latest = [...this.snapshots].reverse().find((s) => s.period === bucket);

    const dashboard: RevenueDashboard = {
      period: bucket,
      totalRevenueCents: revenue.totalRevenueCents,
      mrrCents,
      arrCents,
      arpaCents: Math.round(arpaCents * 100) / 100,
      activeTenants: activeTenants.length,
      churnRate: churn.churnRate,
      revenueByResource: revenue.revenueByResource,
    };
    if (latest) dashboard.latestSnapshotAt = latest.takenAt;
    return dashboard;
  }

  getCohorts(): CohortReport[] {
    const tenants = getTenantIsolationEngine().listTenants();

    // Group by created month if available, else by first seen year-month from id entropy
    const cohorts: Record<string, { tenants: number; active: number; inactive: number }> = {};
    for (const t of tenants) {
      const createdAt = (t as { createdAt?: string }).createdAt;
      const key = createdAt ? createdAt.slice(0, 7) : 'unknown';
      cohorts[key] ??= { tenants: 0, active: 0, inactive: 0 };
      cohorts[key]!.tenants++;
      if (t.status === 'active') cohorts[key]!.active++;
      else cohorts[key]!.inactive++;
    }

    return Object.entries(cohorts)
      .map(([cohortKey, v]) => ({
        cohortKey,
        tenants: v.tenants,
        active: v.active,
        inactive: v.inactive,
        activityRate: v.tenants > 0 ? v.active / v.tenants : 0,
      }))
      .sort((a, b) => a.cohortKey.localeCompare(b.cohortKey));
  }

  analyzeChurn(): ChurnReport {
    const tenants = getTenantIsolationEngine().listTenants();
    const churned = tenants.filter((t) => t.status !== 'active');
    const churnRate = tenants.length > 0 ? churned.length / tenants.length : 0;
    return {
      totalTenants: tenants.length,
      churnedTenants: churned.length,
      churnRate,
      churnedIds: churned.map((t) => t.id),
    };
  }

  getSnapshots(limit = 50): RevenueSnapshot[] {
    return this.snapshots.slice(-limit).reverse();
  }
}

let _engine: RevenueDashboardEngine | null = null;
export function getRevenueDashboardEngine(): RevenueDashboardEngine {
  if (!_engine) _engine = new RevenueDashboardEngine();
  return _engine;
}

export function resetRevenueDashboardEngine(): void {
  _engine = null;
}

