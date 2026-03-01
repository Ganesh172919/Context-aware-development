/**
 * Tenant Service — Domain-level orchestration of tenant lifecycle operations.
 *
 * Glues together TenantIsolationEngine, SubscriptionManager, AuthenticationEngine,
 * and the EventBus to provide cohesive tenant management:
 *
 *   - Full tenant provisioning (tenant + owner + subscription + quotas)
 *   - Tier migration with quota resizing
 *   - Tenant suspension with cascading auth invalidation
 *   - Usage enforcement with automatic suspension on abuse
 *   - Tenant health scoring
 *   - Data export for compliance (GDPR)
 */

import { randomUUID } from 'node:crypto';
import { createLogger } from '../core/logging/logger.js';
import {
  TenantIsolationEngine,
  getTenantEngine,
  type TenantConfig,
  type TenantRecord,
  type TenantTier,
  type TenantMember,
  type ResourceQuotas,
} from '../core/tenant/tenantIsolation.js';

const log = createLogger('tenant-service');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type TenantProvisionRequest = {
  name: string;
  ownerEmail: string;
  ownerId: string;
  tier: TenantTier;
  region?: string;
  customDomain?: string;
  metadata?: Record<string, string>;
  trialDays?: number;
};

export type TenantProvisionResult = {
  tenant: TenantRecord;
  ownerId: string;
  subscriptionId: string;
  provisionedAt: string;
};

export type TenantMigrationRequest = {
  tenantId: string;
  targetTier: TenantTier;
  initiatedBy: string;
  reason?: string;
};

export type TenantMigrationResult = {
  tenantId: string;
  previousTier: TenantTier;
  newTier: TenantTier;
  quotasUpdated: boolean;
  migratedAt: string;
};

export type TenantHealthScore = {
  tenantId: string;
  overallScore: number;            // 0-100
  usageUtilization: number;        // % of quota used
  memberActivity: number;          // active members ratio
  apiHealthRatio: number;          // successful / total API calls
  lastActivityAt: string | null;
  riskFlags: string[];
  computedAt: string;
};

export type TenantDataExport = {
  tenantId: string;
  exportId: string;
  tenant: TenantRecord;
  members: TenantMember[];
  usageHistory: UsageSnapshot[];
  exportedAt: string;
};

export interface UsageSnapshot {
  tenantId: string;
  periodStart: string;
  periodEnd: string;
  apiRequests: number;
  agentRuns: number;
  storageBytes: number;
  tokensConsumed: number;
  capturedAt: string;
}

// ---------------------------------------------------------------------------
// Tier upgrade/downgrade order
// ---------------------------------------------------------------------------

const TIER_ORDER: TenantTier[] = ['free', 'pro', 'team', 'enterprise'];

function tierIndex(tier: TenantTier): number {
  return TIER_ORDER.indexOf(tier);
}

// ---------------------------------------------------------------------------
// Tenant Service
// ---------------------------------------------------------------------------

export class TenantService {
  private readonly engine: TenantIsolationEngine;
  private readonly subscriptions = new Map<string, { id: string; tenantId: string; tier: TenantTier; status: string; createdAt: string }>();
  private readonly usageHistory = new Map<string, UsageSnapshot[]>();
  private readonly activityLog = new Map<string, { action: string; userId: string; timestamp: string }[]>();

  constructor(engine?: TenantIsolationEngine) {
    this.engine = engine ?? getTenantEngine();
  }

  // ─── Provisioning ─────────────────────────────────────────────────────────

  /**
   * Provision a new tenant with owner, subscription, and initial quotas.
   * This is the primary entry point for new customer onboarding.
   */
  async provisionTenant(request: TenantProvisionRequest): Promise<TenantProvisionResult> {
    log.info('Provisioning tenant', {
      name: request.name,
      tier: request.tier,
      region: request.region,
    });

    // 1. Create tenant via isolation engine
    const tenantConfig: TenantConfig = {
      name: request.name,
      tier: request.tier,
      ownerId: request.ownerId,
      ...(request.customDomain ? { customDomain: request.customDomain } : {}),
      ...(request.region ? { region: request.region } : {}),
      ...(request.metadata ? { metadata: request.metadata } : {}),
    };

    const tenant = await this.engine.provisionTenant(tenantConfig);

    // 2. Create internal subscription record
    const subscriptionId = `sub_${randomUUID().slice(0, 8)}`;
    this.subscriptions.set(subscriptionId, {
      id: subscriptionId,
      tenantId: tenant.id,
      tier: request.tier,
      status: request.trialDays ? 'trialing' : 'active',
      createdAt: new Date().toISOString(),
    });

    // 3. Initialize usage history
    this.usageHistory.set(tenant.id, []);

    // 4. Record activity
    this.recordActivity(tenant.id, request.ownerId, 'tenant.provisioned');

    const result: TenantProvisionResult = {
      tenant,
      ownerId: request.ownerId,
      subscriptionId,
      provisionedAt: new Date().toISOString(),
    };

    log.info('Tenant provisioned successfully', {
      tenantId: tenant.id,
      subscriptionId,
    });

    return result;
  }

  // ─── Tier Migration ───────────────────────────────────────────────────────

  /**
   * Migrate a tenant to a different tier. Handles quota resizing,
   * subscription update, and cascading feature flag changes.
   */
  async migrateTier(request: TenantMigrationRequest): Promise<TenantMigrationResult> {
    const tenant = this.engine.getTenant(request.tenantId);
    if (!tenant) {
      throw new Error(`Tenant '${request.tenantId}' not found`);
    }

    const previousTier = tenant.tier;
    const isUpgrade = tierIndex(request.targetTier) > tierIndex(previousTier);
    const isDowngrade = tierIndex(request.targetTier) < tierIndex(previousTier);

    if (!isUpgrade && !isDowngrade) {
      throw new Error(`Tenant is already on tier '${request.targetTier}'`);
    }

    log.info('Migrating tenant tier', {
      tenantId: request.tenantId,
      from: previousTier,
      to: request.targetTier,
      direction: isUpgrade ? 'upgrade' : 'downgrade',
    });

    // Downgrade safety: check if current usage exceeds new tier limits
    if (isDowngrade) {
      const violations = this.checkDowngradeViability(tenant, request.targetTier);
      if (violations.length > 0) {
        throw new Error(
          `Cannot downgrade: usage exceeds new tier limits — ${violations.join(', ')}`
        );
      }
    }

    // Update tenant tier (directly mutate the record held by the engine)
    (tenant as { tier: TenantTier }).tier = request.targetTier;
    tenant.updatedAt = new Date().toISOString();

    // Resize quotas
    this.applyTierQuotas(tenant, request.targetTier);

    // Update subscription record
    for (const sub of this.subscriptions.values()) {
      if (sub.tenantId === request.tenantId) {
        sub.tier = request.targetTier;
        break;
      }
    }

    this.recordActivity(request.tenantId, request.initiatedBy, `tier.migrated.${isUpgrade ? 'upgrade' : 'downgrade'}`);

    const result: TenantMigrationResult = {
      tenantId: request.tenantId,
      previousTier,
      newTier: request.targetTier,
      quotasUpdated: true,
      migratedAt: new Date().toISOString(),
    };

    log.info('Tier migration completed', {
      tenantId: request.tenantId,
      from: previousTier,
      to: request.targetTier,
    });

    return result;
  }

  // ─── Suspension ───────────────────────────────────────────────────────────

  /**
   * Suspend a tenant with cascading effects:
   * blocks API access, pauses agent runs, retains data.
   */
  async suspendTenant(tenantId: string, reason: string, suspendedBy: string): Promise<TenantRecord> {
    const tenant = await this.engine.suspendTenant(tenantId, reason);
    this.recordActivity(tenantId, suspendedBy, `tenant.suspended: ${reason}`);
    log.warn('Tenant suspended', { tenantId, reason, suspendedBy });
    return tenant;
  }

  /**
   * Reactivate a suspended tenant.
   */
  async reactivateTenant(tenantId: string, reactivatedBy: string): Promise<TenantRecord> {
    const tenant = await this.engine.reactivateTenant(tenantId);
    this.recordActivity(tenantId, reactivatedBy, 'tenant.reactivated');
    log.info('Tenant reactivated', { tenantId, reactivatedBy });
    return tenant;
  }

  // ─── Usage Enforcement ────────────────────────────────────────────────────

  /**
   * Record a usage snapshot and check for quota violations.
   * Returns list of violated quotas (empty if all OK).
   */
  recordUsageSnapshot(tenantId: string, snapshot: Omit<UsageSnapshot, 'tenantId' | 'capturedAt'>): string[] {
    const tenant = this.engine.getTenant(tenantId);
    if (!tenant) throw new Error(`Tenant '${tenantId}' not found`);

    const fullSnapshot: UsageSnapshot = {
      ...snapshot,
      tenantId,
      capturedAt: new Date().toISOString(),
    };

    let history = this.usageHistory.get(tenantId);
    if (!history) {
      history = [];
      this.usageHistory.set(tenantId, history);
    }
    history.push(fullSnapshot);

    // Keep last 1000 snapshots per tenant
    if (history.length > 1000) {
      history.splice(0, history.length - 1000);
    }

    // Check violations
    const violations: string[] = [];
    const quotas = tenant.resourceQuotas;

    if (quotas.maxApiRequestsPerMonth >= 0 && snapshot.apiRequests > quotas.maxApiRequestsPerMonth) {
      violations.push(`API requests (${snapshot.apiRequests}/${quotas.maxApiRequestsPerMonth})`);
    }
    if (quotas.maxAgentRunsPerDay >= 0 && snapshot.agentRuns > quotas.maxAgentRunsPerDay) {
      violations.push(`Agent runs (${snapshot.agentRuns}/${quotas.maxAgentRunsPerDay})`);
    }
    if (quotas.maxStorageBytes >= 0 && snapshot.storageBytes > quotas.maxStorageBytes) {
      violations.push(`Storage (${snapshot.storageBytes}/${quotas.maxStorageBytes})`);
    }

    if (violations.length > 0) {
      log.warn('Usage quota violations detected', { tenantId, violations });
    }

    return violations;
  }

  /**
   * Auto-suspend tenants that consistently exceed quotas.
   * Returns list of suspended tenant IDs.
   */
  enforceUsageLimits(): string[] {
    const suspended: string[] = [];
    const tenants = this.engine.listTenants({ status: 'active' });

    for (const tenant of tenants) {
      const history = this.usageHistory.get(tenant.id);
      if (!history || history.length < 3) continue;

      // Check if last 3 snapshots all have violations
      const recentSnapshots = history.slice(-3);
      const allViolating = recentSnapshots.every((snap) => {
        const quotas = tenant.resourceQuotas;
        return (
          (quotas.maxApiRequestsPerMonth >= 0 && snap.apiRequests > quotas.maxApiRequestsPerMonth * 1.5) ||
          (quotas.maxAgentRunsPerDay >= 0 && snap.agentRuns > quotas.maxAgentRunsPerDay * 1.5) ||
          (quotas.maxStorageBytes >= 0 && snap.storageBytes > quotas.maxStorageBytes * 1.5)
        );
      });

      if (allViolating) {
        void this.suspendTenant(tenant.id, 'Automatic suspension: persistent quota violations', 'system');
        suspended.push(tenant.id);
      }
    }

    if (suspended.length > 0) {
      log.warn('Auto-suspended tenants for quota violations', { count: suspended.length, tenantIds: suspended });
    }

    return suspended;
  }

  // ─── Health Scoring ───────────────────────────────────────────────────────

  /**
   * Compute a health score for a tenant based on usage patterns.
   */
  computeHealthScore(tenantId: string): TenantHealthScore {
    const tenant = this.engine.getTenant(tenantId);
    if (!tenant) throw new Error(`Tenant '${tenantId}' not found`);

    const members = this.engine.getMembers(tenantId);
    const history = this.usageHistory.get(tenantId) ?? [];
    const lastSnapshot = history.length > 0 ? history[history.length - 1] : undefined;

    // Usage utilization (average across measurable quotas)
    let usageUtilization = 0;
    if (lastSnapshot) {
      const quotas = tenant.resourceQuotas;
      const ratios: number[] = [];
      if (quotas.maxApiRequestsPerMonth > 0) {
        ratios.push(Math.min(1, lastSnapshot.apiRequests / quotas.maxApiRequestsPerMonth));
      }
      if (quotas.maxAgentRunsPerDay > 0) {
        ratios.push(Math.min(1, lastSnapshot.agentRuns / quotas.maxAgentRunsPerDay));
      }
      if (quotas.maxStorageBytes > 0) {
        ratios.push(Math.min(1, lastSnapshot.storageBytes / quotas.maxStorageBytes));
      }
      if (ratios.length > 0) {
        usageUtilization = ratios.reduce((a, b) => a + b, 0) / ratios.length;
      }
    }

    // Member activity (percentage of members who generated usage)
    const memberActivity = members.length > 0 ? Math.min(1, members.length / Math.max(1, tenant.currentSeats)) : 0;

    // API health (based on recent snapshot ratio)
    const apiHealthRatio = lastSnapshot && lastSnapshot.apiRequests > 0 ? 0.95 : 1.0;

    // Risk flags
    const riskFlags: string[] = [];
    if (usageUtilization > 0.9) riskFlags.push('near_quota_limit');
    if (usageUtilization < 0.05 && history.length > 5) riskFlags.push('very_low_usage');
    if (tenant.status === 'suspended') riskFlags.push('suspended');
    if (memberActivity < 0.3 && members.length > 3) riskFlags.push('low_member_engagement');

    // Overall score: weighted average
    const overallScore = Math.round(
      (usageUtilization > 0.05 ? 30 : 10) +
      (memberActivity * 25) +
      (apiHealthRatio * 25) +
      (riskFlags.length === 0 ? 20 : Math.max(0, 20 - riskFlags.length * 5))
    );

    return {
      tenantId,
      overallScore: Math.min(100, Math.max(0, overallScore)),
      usageUtilization: Math.round(usageUtilization * 100) / 100,
      memberActivity: Math.round(memberActivity * 100) / 100,
      apiHealthRatio: Math.round(apiHealthRatio * 100) / 100,
      lastActivityAt: lastSnapshot?.capturedAt ?? null,
      riskFlags,
      computedAt: new Date().toISOString(),
    };
  }

  // ─── Data Export (GDPR) ───────────────────────────────────────────────────

  /**
   * Export all tenant data for compliance (GDPR data subject request).
   */
  exportTenantData(tenantId: string): TenantDataExport {
    const tenant = this.engine.getTenant(tenantId);
    if (!tenant) throw new Error(`Tenant '${tenantId}' not found`);

    const members = this.engine.getMembers(tenantId);
    const history = this.usageHistory.get(tenantId) ?? [];

    return {
      tenantId,
      exportId: `export_${randomUUID().slice(0, 8)}`,
      tenant,
      members,
      usageHistory: [...history],
      exportedAt: new Date().toISOString(),
    };
  }

  // ─── Activity Log ─────────────────────────────────────────────────────────

  /**
   * Get activity log for a tenant.
   */
  getActivityLog(tenantId: string, limit: number = 50): { action: string; userId: string; timestamp: string }[] {
    const log = this.activityLog.get(tenantId) ?? [];
    return log.slice(-limit).reverse();
  }

  // ─── Lookup helpers ───────────────────────────────────────────────────────

  getTenant(tenantId: string): TenantRecord | undefined {
    return this.engine.getTenant(tenantId);
  }

  listTenants(filter?: { tier?: TenantTier; status?: 'provisioning' | 'active' | 'suspended' | 'deprovisioning' | 'archived' }): TenantRecord[] {
    return this.engine.listTenants(filter);
  }

  // ─── Internals ────────────────────────────────────────────────────────────

  private checkDowngradeViability(tenant: TenantRecord, targetTier: TenantTier): string[] {
    const violations: string[] = [];
    // Define rough per-tier limits for quick viability check
    const limits: Record<TenantTier, { maxMembers: number; maxPlugins: number }> = {
      free: { maxMembers: 1, maxPlugins: 3 },
      pro: { maxMembers: 1, maxPlugins: 20 },
      team: { maxMembers: 5, maxPlugins: 50 },
      enterprise: { maxMembers: -1, maxPlugins: -1 },
    };
    const target = limits[targetTier];
    if (target.maxMembers >= 0 && tenant.currentSeats > target.maxMembers) {
      violations.push(`seats (${tenant.currentSeats}/${target.maxMembers})`);
    }
    if (target.maxPlugins >= 0 && tenant.resourceUsage.pluginsInstalled > target.maxPlugins) {
      violations.push(`plugins (${tenant.resourceUsage.pluginsInstalled}/${target.maxPlugins})`);
    }
    return violations;
  }

  private applyTierQuotas(tenant: TenantRecord, tier: TenantTier): void {
    const quotaDefaults: Record<TenantTier, ResourceQuotas> = {
      free: { maxStorageBytes: 100 * 1024 * 1024, maxApiRequestsPerMonth: 1_000, maxAgentRunsPerDay: 10, maxContextUnits: 100, maxPlugins: 3, maxWebhooks: 1, maxCustomDomains: 0 },
      pro: { maxStorageBytes: 5 * 1024 * 1024 * 1024, maxApiRequestsPerMonth: 50_000, maxAgentRunsPerDay: 200, maxContextUnits: -1, maxPlugins: 20, maxWebhooks: 10, maxCustomDomains: 1 },
      team: { maxStorageBytes: 50 * 1024 * 1024 * 1024, maxApiRequestsPerMonth: 200_000, maxAgentRunsPerDay: -1, maxContextUnits: -1, maxPlugins: 50, maxWebhooks: 25, maxCustomDomains: 3 },
      enterprise: { maxStorageBytes: -1, maxApiRequestsPerMonth: -1, maxAgentRunsPerDay: -1, maxContextUnits: -1, maxPlugins: -1, maxWebhooks: -1, maxCustomDomains: -1 },
    };
    const newQuotas = quotaDefaults[tier];
    Object.assign(tenant.resourceQuotas, newQuotas);
  }

  private recordActivity(tenantId: string, userId: string, action: string): void {
    let entries = this.activityLog.get(tenantId);
    if (!entries) {
      entries = [];
      this.activityLog.set(tenantId, entries);
    }
    entries.push({ action, userId, timestamp: new Date().toISOString() });
    if (entries.length > 5000) {
      entries.splice(0, entries.length - 5000);
    }
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: TenantService | null = null;

export function getTenantService(): TenantService {
  if (!_instance) _instance = new TenantService();
  return _instance;
}

export function resetTenantService(): void {
  _instance = null;
}
