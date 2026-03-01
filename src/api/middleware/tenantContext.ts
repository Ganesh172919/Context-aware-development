/**
 * Tenant Context Middleware — Injects tenant context into the request scope.
 *
 * This middleware:
 *   1. Extracts the tenant identifier from the request (header, subdomain, or API key)
 *   2. Resolves the tenant from the TenantStore
 *   3. Validates tenant status (active/suspended)
 *   4. Wraps the request handler in a tenant context scope (AsyncLocalStorage)
 *   5. Adds tenant metadata to the request for downstream use
 *
 * All downstream code can use getCurrentTenant() without explicit parameter passing.
 *
 * Usage:
 *   app.use(createTenantMiddleware());
 */

import { createLogger } from '../../core/logging/logger.js';
import {
  getTenantStore,
  runInTenantContext,
  type Tenant,
  type TenantContext,
} from '../../infra/multiTenant.js';
import { randomUUID } from 'node:crypto';

const log = createLogger('tenant-middleware');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface TenantMiddlewareConfig {
  /** Header name for tenant ID. Default: 'x-tenant-id'. */
  tenantHeader?: string;
  /** Header name for API key (alternative tenant resolution). Default: 'x-api-key'. */
  apiKeyHeader?: string;
  /** Allow requests without tenant context (e.g., public endpoints). Default: false. */
  allowAnonymous?: boolean;
  /** Custom tenant resolver function. */
  resolveTenant?: (headers: Record<string, string | undefined>) => string | null;
}

export interface MiddlewareRequest {
  headers: Record<string, string | undefined>;
  url?: string;
  method?: string;
}

export interface MiddlewareResponse {
  status: (code: number) => MiddlewareResponse;
  json: (body: Record<string, unknown>) => void;
}

export type NextFunction = () => void | Promise<void>;

// ---------------------------------------------------------------------------
// Tenant resolution strategies
// ---------------------------------------------------------------------------

/**
 * Resolve tenant ID from request headers.
 */
function resolveFromHeaders(
  headers: Record<string, string | undefined>,
  config: Required<Pick<TenantMiddlewareConfig, 'tenantHeader' | 'apiKeyHeader'>>,
): string | null {
  // Priority 1: Explicit tenant header
  const tenantId = headers[config.tenantHeader.toLowerCase()];
  if (tenantId) return tenantId;

  // Priority 2: API key → tenant mapping (simplified)
  const apiKey = headers[config.apiKeyHeader.toLowerCase()];
  if (apiKey) {
    // In a full implementation, look up the API key in the apiKeyManager
    // and resolve to tenant. For now, extract tenant prefix if present.
    const parts = apiKey.split('_');
    if (parts.length >= 2) return parts[0]!;
  }

  return null;
}

/**
 * Resolve tenant from subdomain (e.g., acme.contextos.dev).
 */
function resolveFromSubdomain(host: string | undefined): string | null {
  if (!host) return null;
  const parts = host.split('.');
  if (parts.length >= 3) {
    return parts[0]!; // subdomain = tenant slug
  }
  return null;
}

// ---------------------------------------------------------------------------
// Middleware factory
// ---------------------------------------------------------------------------

/**
 * Create a tenant context middleware function.
 *
 * This follows a generic middleware signature that works with Express, Fastify,
 * or any framework that uses (req, res, next) pattern.
 */
export function createTenantMiddleware(config?: TenantMiddlewareConfig) {
  const tenantHeader = config?.tenantHeader ?? 'x-tenant-id';
  const apiKeyHeader = config?.apiKeyHeader ?? 'x-api-key';
  const allowAnonymous = config?.allowAnonymous ?? false;
  const customResolver = config?.resolveTenant;

  return async function tenantMiddleware(
    req: MiddlewareRequest,
    res: MiddlewareResponse,
    next: NextFunction,
  ): Promise<void> {
    const store = getTenantStore();

    // Resolve tenant ID
    let tenantId: string | null = null;

    if (customResolver) {
      tenantId = customResolver(req.headers);
    }

    if (!tenantId) {
      tenantId = resolveFromHeaders(req.headers, { tenantHeader, apiKeyHeader });
    }

    if (!tenantId) {
      tenantId = resolveFromSubdomain(req.headers['host']);
    }

    // No tenant found
    if (!tenantId) {
      if (allowAnonymous) {
        await next();
        return;
      }

      log.warn('Request missing tenant identifier', {
        url: req.url,
        method: req.method,
      });
      res.status(400).json({
        error: {
          code: 'MISSING_TENANT',
          message: 'Tenant identifier is required. Provide via X-Tenant-ID header.',
        },
      });
      return;
    }

    // Resolve tenant
    let tenant: Tenant | undefined = store.getById(tenantId);
    if (!tenant) {
      tenant = store.getBySlug(tenantId);
    }

    if (!tenant) {
      log.warn('Tenant not found', { tenantId });
      res.status(404).json({
        error: {
          code: 'TENANT_NOT_FOUND',
          message: `Tenant '${tenantId}' not found.`,
        },
      });
      return;
    }

    // Check tenant status
    if (tenant.status !== 'active') {
      log.warn('Tenant not active', { tenantId: tenant.id, status: tenant.status });
      res.status(403).json({
        error: {
          code: 'TENANT_INACTIVE',
          message: `Tenant '${tenant.slug}' is ${tenant.status}.`,
        },
      });
      return;
    }

    // Build tenant context
    const context: TenantContext = {
      tenant,
      requestId: req.headers['x-request-id'] ?? randomUUID(),
    };
    if (req.headers['x-user-id'] !== undefined) context.userId = req.headers['x-user-id'];
    if (req.headers['x-session-id'] !== undefined) context.sessionId = req.headers['x-session-id'];

    // Run the rest of the request within tenant context
    await runInTenantContext(context, next);
  };
}
