/**
 * Multi-Tenant System — Tenant isolation and context management.
 *
 * Provides the data-isolation layer for SaaS multi-tenancy:
 *   - Tenant registration and lifecycle management
 *   - Tenant context propagation (via AsyncLocalStorage)
 *   - Tenant-scoped data access helpers
 *   - Tier-based resource limits per tenant
 *   - Tenant metadata and configuration
 *
 * All other modules can call `getCurrentTenant()` to get the active tenant
 * without explicit parameter passing (stored in ALS for request scope).
 *
 * Usage:
 *   // In middleware: set tenant for the request
 *   runInTenantContext(tenant, async () => {
 *     const t = getCurrentTenant(); // available anywhere within this scope
 *     await doWork();
 *   });
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { createLogger } from '../core/logging/logger.js';

const log = createLogger('multi-tenant');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type TenantTier = 'free' | 'pro' | 'team' | 'enterprise';

export type TenantStatus = 'active' | 'suspended' | 'pending' | 'deactivated';

export interface TenantLimits {
  /** Maximum context units allowed. */
  maxContextUnits: number;
  /** Maximum agent runs per day. */
  maxAgentRunsPerDay: number;
  /** Maximum retrieval queries per day. */
  maxRetrievalQueriesPerDay: number;
  /** Maximum storage in bytes. */
  maxStorageBytes: number;
  /** Maximum team members (team/enterprise only). */
  maxTeamMembers: number;
  /** Maximum plugins installed. */
  maxPlugins: number;
  /** API rate limit (requests/minute). */
  apiRateLimit: number;
}

export interface Tenant {
  id: string;
  name: string;
  slug: string;
  tier: TenantTier;
  status: TenantStatus;
  ownerId: string;
  limits: TenantLimits;
  metadata: Record<string, unknown>;
  region: string;
  createdAt: string;
  updatedAt: string;
}

export interface TenantContext {
  tenant: Tenant;
  requestId: string;
  userId?: string;
  sessionId?: string;
}

export interface CreateTenantOptions {
  name: string;
  slug: string;
  ownerId: string;
  tier?: TenantTier;
  region?: string;
  metadata?: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Default tier limits
// ---------------------------------------------------------------------------

export const TIER_LIMITS: Record<TenantTier, TenantLimits> = {
  free: {
    maxContextUnits: 500,
    maxAgentRunsPerDay: 5,
    maxRetrievalQueriesPerDay: 100,
    maxStorageBytes: 50 * 1024 * 1024,       // 50 MB
    maxTeamMembers: 1,
    maxPlugins: 3,
    apiRateLimit: 30,
  },
  pro: {
    maxContextUnits: 10_000,
    maxAgentRunsPerDay: 100,
    maxRetrievalQueriesPerDay: 5_000,
    maxStorageBytes: 1024 * 1024 * 1024,      // 1 GB
    maxTeamMembers: 1,
    maxPlugins: 20,
    apiRateLimit: 300,
  },
  team: {
    maxContextUnits: 100_000,
    maxAgentRunsPerDay: 500,
    maxRetrievalQueriesPerDay: 25_000,
    maxStorageBytes: 10 * 1024 * 1024 * 1024, // 10 GB
    maxTeamMembers: 50,
    maxPlugins: 100,
    apiRateLimit: 1_000,
  },
  enterprise: {
    maxContextUnits: Number.MAX_SAFE_INTEGER,
    maxAgentRunsPerDay: Number.MAX_SAFE_INTEGER,
    maxRetrievalQueriesPerDay: Number.MAX_SAFE_INTEGER,
    maxStorageBytes: Number.MAX_SAFE_INTEGER,
    maxTeamMembers: Number.MAX_SAFE_INTEGER,
    maxPlugins: Number.MAX_SAFE_INTEGER,
    apiRateLimit: 10_000,
  },
};

// ---------------------------------------------------------------------------
// AsyncLocalStorage for tenant context propagation
// ---------------------------------------------------------------------------

const tenantStorage = new AsyncLocalStorage<TenantContext>();

/**
 * Get the current tenant context from the async local storage.
 * Returns null if called outside a tenant scope.
 */
export function getCurrentTenantContext(): TenantContext | null {
  return tenantStorage.getStore() ?? null;
}

/**
 * Get the current tenant or throw if not in a tenant scope.
 */
export function getCurrentTenant(): Tenant {
  const ctx = getCurrentTenantContext();
  if (!ctx) {
    throw new Error('No tenant context — operation must run within a tenant scope');
  }
  return ctx.tenant;
}

/**
 * Get the current request ID from tenant context.
 */
export function getCurrentRequestId(): string | undefined {
  return getCurrentTenantContext()?.requestId;
}

/**
 * Run a function within a tenant context scope.
 * All code within the callback can access the tenant via getCurrentTenant().
 */
export function runInTenantContext<T>(
  context: TenantContext,
  fn: () => T | Promise<T>,
): T | Promise<T> {
  return tenantStorage.run(context, fn);
}

// ---------------------------------------------------------------------------
// Tenant Store — In-memory tenant registry
// ---------------------------------------------------------------------------

export class TenantStore {
  private tenants = new Map<string, Tenant>();
  private slugIndex = new Map<string, string>();

  /**
   * Create a new tenant.
   */
  create(options: CreateTenantOptions): Tenant {
    if (this.slugIndex.has(options.slug)) {
      throw new Error(`Tenant slug already exists: ${options.slug}`);
    }

    const tier = options.tier ?? 'free';
    const now = new Date().toISOString();

    const tenant: Tenant = {
      id: randomUUID(),
      name: options.name,
      slug: options.slug,
      tier,
      status: 'active',
      ownerId: options.ownerId,
      limits: { ...TIER_LIMITS[tier] },
      metadata: options.metadata ?? {},
      region: options.region ?? 'us-east-1',
      createdAt: now,
      updatedAt: now,
    };

    this.tenants.set(tenant.id, tenant);
    this.slugIndex.set(tenant.slug, tenant.id);

    log.info('Tenant created', { tenantId: tenant.id, slug: tenant.slug, tier });
    return tenant;
  }

  /**
   * Get a tenant by ID.
   */
  getById(id: string): Tenant | undefined {
    return this.tenants.get(id);
  }

  /**
   * Get a tenant by slug.
   */
  getBySlug(slug: string): Tenant | undefined {
    const id = this.slugIndex.get(slug);
    return id ? this.tenants.get(id) : undefined;
  }

  /**
   * Update tenant tier and recalculate limits.
   */
  updateTier(tenantId: string, newTier: TenantTier): Tenant {
    const tenant = this.tenants.get(tenantId);
    if (!tenant) throw new Error(`Tenant not found: ${tenantId}`);

    const previousTier = tenant.tier;
    tenant.tier = newTier;
    tenant.limits = { ...TIER_LIMITS[newTier] };
    tenant.updatedAt = new Date().toISOString();

    log.info('Tenant tier updated', {
      tenantId,
      from: previousTier,
      to: newTier,
    });

    return tenant;
  }

  /**
   * Update tenant status.
   */
  updateStatus(tenantId: string, status: TenantStatus): Tenant {
    const tenant = this.tenants.get(tenantId);
    if (!tenant) throw new Error(`Tenant not found: ${tenantId}`);

    tenant.status = status;
    tenant.updatedAt = new Date().toISOString();

    log.info('Tenant status updated', { tenantId, status });
    return tenant;
  }

  /**
   * Update tenant metadata.
   */
  updateMetadata(tenantId: string, metadata: Record<string, unknown>): Tenant {
    const tenant = this.tenants.get(tenantId);
    if (!tenant) throw new Error(`Tenant not found: ${tenantId}`);

    tenant.metadata = { ...tenant.metadata, ...metadata };
    tenant.updatedAt = new Date().toISOString();

    return tenant;
  }

  /**
   * Override specific limits for a tenant (e.g., enterprise custom agreements).
   */
  overrideLimits(tenantId: string, overrides: Partial<TenantLimits>): Tenant {
    const tenant = this.tenants.get(tenantId);
    if (!tenant) throw new Error(`Tenant not found: ${tenantId}`);

    tenant.limits = { ...tenant.limits, ...overrides };
    tenant.updatedAt = new Date().toISOString();

    log.info('Tenant limits overridden', { tenantId, overrides });
    return tenant;
  }

  /**
   * Delete a tenant.
   */
  delete(tenantId: string): boolean {
    const tenant = this.tenants.get(tenantId);
    if (!tenant) return false;

    this.slugIndex.delete(tenant.slug);
    this.tenants.delete(tenantId);

    log.info('Tenant deleted', { tenantId, slug: tenant.slug });
    return true;
  }

  /**
   * List all tenants, optionally filtered by status.
   */
  list(filter?: { status?: TenantStatus; tier?: TenantTier }): Tenant[] {
    let results = [...this.tenants.values()];

    if (filter?.status) {
      results = results.filter((t) => t.status === filter.status);
    }
    if (filter?.tier) {
      results = results.filter((t) => t.tier === filter.tier);
    }

    return results;
  }

  /**
   * Get tenant count by tier.
   */
  countByTier(): Record<TenantTier, number> {
    const counts: Record<TenantTier, number> = { free: 0, pro: 0, team: 0, enterprise: 0 };
    for (const tenant of this.tenants.values()) {
      counts[tenant.tier]++;
    }
    return counts;
  }

  /**
   * Check if a tenant has capacity for a limit type.
   */
  checkLimit(tenantId: string, limitKey: keyof TenantLimits, currentUsage: number): boolean {
    const tenant = this.tenants.get(tenantId);
    if (!tenant) return false;
    return currentUsage < tenant.limits[limitKey];
  }

  /**
   * Clear all tenants (for testing).
   */
  clear(): void {
    this.tenants.clear();
    this.slugIndex.clear();
  }

  /**
   * Get diagnostics.
   */
  diagnostics(): {
    totalTenants: number;
    byTier: Record<TenantTier, number>;
    byStatus: Record<TenantStatus, number>;
  } {
    const byTier: Record<TenantTier, number> = { free: 0, pro: 0, team: 0, enterprise: 0 };
    const byStatus: Record<TenantStatus, number> = {
      active: 0,
      suspended: 0,
      pending: 0,
      deactivated: 0,
    };

    for (const tenant of this.tenants.values()) {
      byTier[tenant.tier]++;
      byStatus[tenant.status]++;
    }

    return {
      totalTenants: this.tenants.size,
      byTier,
      byStatus,
    };
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: TenantStore | null = null;

export function getTenantStore(): TenantStore {
  if (!_instance) {
    _instance = new TenantStore();
  }
  return _instance;
}

export function resetTenantStore(): void {
  if (_instance) {
    _instance.clear();
    _instance = null;
  }
}
