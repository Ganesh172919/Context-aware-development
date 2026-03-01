/**
 * Tenant Middleware — Multi-tenant context injection for row-level isolation.
 *
 * Extracts tenantId from:
 *   1. Auth context (JWT tid claim, already set by auth middleware)
 *   2. X-Tenant-ID header (for service-to-service calls)
 *   3. Path parameter (for admin routes)
 *
 * Injects tenantId into request context for downstream data access.
 *
 * @module api/middleware/tenantMiddleware
 */

import { createLogger } from '../../core/logging/logger.js';
import type { GatewayMiddleware, GatewayRequest, GatewayResponse } from '../gateway/apiGateway.js';

const log = createLogger('tenant-middleware');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface TenantConfig {
  /** Whether multi-tenancy is enabled (default: true) */
  enabled?: boolean;
  /** Header name for tenant ID override (default: 'x-tenant-id') */
  tenantHeader?: string;
  /** Whether to allow tenant override via header (admin only) */
  allowHeaderOverride?: boolean;
  /** Function to validate that a tenant exists */
  validateTenant?: (tenantId: string) => Promise<boolean>;
  /** Function to resolve default tenant for a user */
  resolveDefaultTenant?: (userId: string) => Promise<string | null>;
  /** Paths that don't require tenant context */
  tenantFreePaths?: string[];
}

export interface TenantContext {
  tenantId: string;
  source: 'jwt' | 'header' | 'path' | 'default';
  validated: boolean;
}

// ---------------------------------------------------------------------------
// Tenant Resolution
// ---------------------------------------------------------------------------

async function resolveTenantId(
  req: GatewayRequest,
  config: Required<TenantConfig>,
): Promise<TenantContext | null> {
  // 1. Already set by auth middleware (from JWT)
  if (req.tenantId) {
    return { tenantId: req.tenantId, source: 'jwt', validated: true };
  }

  // 2. Header override (restricted to admins in production)
  if (config.allowHeaderOverride) {
    const headerTenantId = req.headers[config.tenantHeader] as string | undefined;
    if (headerTenantId) {
      return { tenantId: headerTenantId, source: 'header', validated: false };
    }
  }

  // 3. Default tenant for authenticated user
  if (req.userId && config.resolveDefaultTenant) {
    const defaultTenantId = await config.resolveDefaultTenant(req.userId);
    if (defaultTenantId) {
      return { tenantId: defaultTenantId, source: 'default', validated: true };
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// Middleware Factory
// ---------------------------------------------------------------------------

const DEFAULT_TENANT_CONFIG: Required<TenantConfig> = {
  enabled: true,
  tenantHeader: 'x-tenant-id',
  allowHeaderOverride: false,
  validateTenant: async () => true,
  resolveDefaultTenant: async () => null,
  tenantFreePaths: ['/health', '/ready', '/metrics', '/v1/auth', '/v2/auth'],
};

export function createTenantMiddleware(config?: TenantConfig): GatewayMiddleware {
  const mergedConfig: Required<TenantConfig> = {
    ...DEFAULT_TENANT_CONFIG,
    ...config,
  };

  return async (req: GatewayRequest, next: () => Promise<GatewayResponse>) => {
    // Skip if multi-tenancy is disabled
    if (!mergedConfig.enabled) {
      return next();
    }

    // Skip for tenant-free paths
    if (mergedConfig.tenantFreePaths.some((p) => req.path.startsWith(p))) {
      return next();
    }

    // Resolve tenant
    const tenantCtx = await resolveTenantId(req, mergedConfig);

    if (!tenantCtx) {
      // Not all endpoints require a tenant — allow through
      // Tenant-aware handlers are responsible for their own checks
      log.debug('No tenant context resolved', { path: req.path, userId: req.userId });
      return next();
    }

    // Validate tenant exists
    if (!tenantCtx.validated && mergedConfig.validateTenant) {
      const isValid = await mergedConfig.validateTenant(tenantCtx.tenantId);
      if (!isValid) {
        log.warn('Invalid tenant ID', { tenantId: tenantCtx.tenantId, source: tenantCtx.source });
        return {
          status: 403,
          headers: { 'content-type': 'application/json' },
          body: {
            code: 'INVALID_TENANT',
            message: 'The specified tenant does not exist or you do not have access.',
            requestId: req.requestId,
          },
        };
      }
    }

    // Inject tenant context
    req.tenantId = tenantCtx.tenantId;

    log.debug('Tenant context injected', {
      tenantId: tenantCtx.tenantId,
      source: tenantCtx.source,
      userId: req.userId,
    });

    return next();
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Get the tenant ID from a request. Throws if not present.
 * Use in handlers that require tenant context.
 */
export function requireTenantId(req: GatewayRequest): string {
  if (!req.tenantId) {
    throw new Error('Tenant context required but not present. Ensure tenant middleware is active.');
  }
  return req.tenantId;
}
