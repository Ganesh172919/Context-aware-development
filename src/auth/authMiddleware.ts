/**
 * Auth Middleware — Unified authentication middleware for the API Gateway.
 *
 * Provides a gateway-compatible middleware that:
 *   1. Extracts credentials from request (JWT token, API key, session cookie)
 *   2. Validates through the appropriate auth strategy
 *   3. Populates the request with user context (userId, role, tier, permissions)
 *   4. Enforces RBAC permissions per route
 *   5. Handles auth errors with standardized responses
 *
 * Auth strategies (checked in priority order):
 *   - Bearer token (Authorization: Bearer <jwt>)
 *   - API key (X-API-Key: ctxos_*)
 *   - Session cookie (ctxos-session=<token>)
 *
 * Usage:
 *   import { createAuthMiddleware } from './authMiddleware.js';
 *   gateway.registerMiddleware(createAuthMiddleware());
 *
 *   // For route-specific permission enforcement:
 *   gateway.registerRoute('POST', '/api/v1/agent/run', handler, {
 *     middlewares: [requirePermissions('agent:run')],
 *   });
 */

import { createLogger } from '../core/logging/logger.js';
import { getEventBus, type BaseEvent } from '../core/events/eventBus.js';
import { getApiKeyManager } from './apiKeyManager.js';
import { getSessionManager } from './sessionManager.js';
import {
  type AuthContext,
  type PermissionValue,
  type Role,
  hasPermission,
  hasAllPermissions,
  buildApiKeyContext,
  Permission,
} from './rbac.js';
import type { MiddlewareFn, GatewayRequest, GatewayResponse } from '../gateway/apiGateway.js';
import { ErrorCodes } from '../gateway/responseFormatter.js';

const log = createLogger('auth-middleware');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface AuthResult {
  authenticated: boolean;
  userId?: string;
  role?: Role;
  tier?: string;
  authContext?: AuthContext;
  strategy?: 'bearer' | 'api_key' | 'session' | 'anonymous';
  error?: string;
}

export interface AuthMiddlewareConfig {
  /** Routes that skip authentication (exact match or prefix). */
  publicRoutes?: string[];
  /** Public route prefixes (startsWith matching). */
  publicPrefixes?: string[];
  /** Whether to allow anonymous access (populate with anonymous context). Default: false. */
  allowAnonymous?: boolean;
  /** Custom user-to-tier resolver. If not provided, defaults to 'free'. */
  tierResolver?: (userId: string) => Promise<string>;
  /** Custom user-to-role resolver. If not provided, uses API key scope or 'developer'. */
  roleResolver?: (userId: string) => Promise<Role>;
}

/** Event emitted on auth attempts. */
export interface AuthAttemptEvent extends BaseEvent {
  strategy: string;
  success: boolean;
  userId?: string;
  ip?: string;
  error?: string;
  requestId: string;
}

// ---------------------------------------------------------------------------
// Default public routes
// ---------------------------------------------------------------------------

const DEFAULT_PUBLIC_ROUTES = new Set([
  '/health',
  '/ready',
  '/live',
  '/api/v1',
  '/api/v2',
]);

const DEFAULT_PUBLIC_PREFIXES = [
  '/api/v1/auth/login',
  '/api/v1/auth/register',
  '/api/v1/auth/forgot-password',
  '/api/v1/docs',
  '/api/v1/openapi',
];

// ---------------------------------------------------------------------------
// Credential extraction helpers
// ---------------------------------------------------------------------------

function extractBearerToken(headers: Record<string, string | string[] | undefined>): string | null {
  const auth = headers['authorization'] || headers['Authorization'];
  if (typeof auth !== 'string') return null;

  const match = auth.match(/^Bearer\s+(\S+)$/i);
  return match?.[1] ?? null;
}

function extractApiKey(headers: Record<string, string | string[] | undefined>): string | null {
  const key = headers['x-api-key'] || headers['X-API-Key'] || headers['X-Api-Key'];
  if (typeof key !== 'string') return null;
  return key.trim() || null;
}

function extractSessionToken(headers: Record<string, string | string[] | undefined>): string | null {
  const cookie = headers['cookie'] || headers['Cookie'];
  if (typeof cookie !== 'string') return null;

  const match = cookie.match(/ctxos-session=([^;]+)/);
  return match?.[1] ?? null;
}

// ---------------------------------------------------------------------------
// Auth strategy implementations
// ---------------------------------------------------------------------------

async function authenticateBearer(
  token: string,
  _config: AuthMiddlewareConfig,
): Promise<AuthResult> {
  try {
    const sm = getSessionManager();
    const session = sm.validateToken(token);

    if (!session) {
      return {
        authenticated: false,
        strategy: 'bearer',
        error: 'Invalid or expired bearer token',
      };
    }

    const role = _config.roleResolver
      ? await _config.roleResolver(session.userId)
      : 'member' as Role;

    const tier = _config.tierResolver
      ? await _config.tierResolver(session.userId)
      : 'free';

    return {
      authenticated: true,
      userId: session.userId,
      role,
      tier,
      strategy: 'bearer',
      authContext: {
        userId: session.userId,
        role,
      },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Bearer auth failed';
    return {
      authenticated: false,
      strategy: 'bearer',
      error: message,
    };
  }
}

async function authenticateApiKey(
  key: string,
  _config: AuthMiddlewareConfig,
): Promise<AuthResult> {
  try {
    const akm = getApiKeyManager();
    const record = akm.validateKey(key);

    const tier = _config.tierResolver
      ? await _config.tierResolver(record.userId)
      : 'pro'; // API key users are at least pro

    const authContext = buildApiKeyContext(record.userId, record.scope);

    return {
      authenticated: true,
      userId: record.userId,
      role: authContext.role,
      tier,
      strategy: 'api_key',
      authContext,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'API key validation failed';
    return {
      authenticated: false,
      strategy: 'api_key',
      error: message,
    };
  }
}

async function authenticateSession(
  token: string,
  _config: AuthMiddlewareConfig,
): Promise<AuthResult> {
  try {
    const sm = getSessionManager();
    const session = sm.validateToken(token);

    if (!session) {
      return {
        authenticated: false,
        strategy: 'session',
        error: 'Invalid or expired session',
      };
    }

    const role = _config.roleResolver
      ? await _config.roleResolver(session.userId)
      : 'member' as Role;

    const tier = _config.tierResolver
      ? await _config.tierResolver(session.userId)
      : 'free';

    return {
      authenticated: true,
      userId: session.userId,
      role,
      tier,
      strategy: 'session',
      authContext: {
        userId: session.userId,
        role,
      },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Session auth failed';
    return {
      authenticated: false,
      strategy: 'session',
      error: message,
    };
  }
}

// ---------------------------------------------------------------------------
// Main authentication function
// ---------------------------------------------------------------------------

async function authenticate(
  req: GatewayRequest,
  config: AuthMiddlewareConfig,
): Promise<AuthResult> {
  // Strategy 1: Bearer token
  const bearerToken = extractBearerToken(req.headers);
  if (bearerToken) {
    return authenticateBearer(bearerToken, config);
  }

  // Strategy 2: API key
  const apiKey = extractApiKey(req.headers);
  if (apiKey) {
    return authenticateApiKey(apiKey, config);
  }

  // Strategy 3: Session cookie
  const sessionToken = extractSessionToken(req.headers);
  if (sessionToken) {
    return authenticateSession(sessionToken, config);
  }

  // No credentials found
  if (config.allowAnonymous) {
    return {
      authenticated: true,
      strategy: 'anonymous',
      tier: 'free',
      authContext: {
        userId: 'anonymous',
        role: 'viewer' as Role,
      },
    };
  }

  return {
    authenticated: false,
    strategy: 'anonymous',
    error: 'No authentication credentials provided',
  };
}

// ---------------------------------------------------------------------------
// Public route matching
// ---------------------------------------------------------------------------

function isPublicRoute(
  path: string,
  publicRoutes: Set<string>,
  publicPrefixes: string[],
): boolean {
  if (publicRoutes.has(path)) return true;
  for (const prefix of publicPrefixes) {
    if (path.startsWith(prefix)) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Auth error response builder
// ---------------------------------------------------------------------------

function authErrorResponse(
  code: string,
  message: string,
  requestId: string,
): GatewayResponse {
  return {
    status: code === ErrorCodes.FORBIDDEN ? 403 : 401,
    headers: {
      'Content-Type': 'application/json',
      'WWW-Authenticate': 'Bearer realm="ContextOS", API-Key',
    },
    body: {
      success: false,
      error: {
        code,
        message,
        details: [],
        retryable: false,
        documentationUrl: 'https://docs.contextos.dev/authentication',
      },
      meta: {
        requestId,
        timestamp: new Date().toISOString(),
        version: 'v1',
      },
    },
  };
}

// ---------------------------------------------------------------------------
// Middleware factory
// ---------------------------------------------------------------------------

/**
 * Create the main authentication middleware.
 *
 * This middleware:
 * 1. Skips authentication for public routes
 * 2. Extracts and validates credentials
 * 3. Populates request with user context
 * 4. Emits auth events for observability
 */
export function createAuthMiddleware(config?: AuthMiddlewareConfig): MiddlewareFn {
  const publicRoutes = new Set([
    ...DEFAULT_PUBLIC_ROUTES,
    ...(config?.publicRoutes ?? []),
  ]);
  const publicPrefixes = [
    ...DEFAULT_PUBLIC_PREFIXES,
    ...(config?.publicPrefixes ?? []),
  ];
  const mergedConfig: AuthMiddlewareConfig = {
    ...config,
    publicRoutes: [...publicRoutes],
    publicPrefixes,
  };

  // Metrics
  let totalAttempts = 0;
  let totalSuccesses = 0;
  let totalFailures = 0;
  const failuresByStrategy = new Map<string, number>();

  return async (req: GatewayRequest, next: () => Promise<GatewayResponse>) => {
    // Skip auth for public routes
    if (isPublicRoute(req.path, publicRoutes, publicPrefixes)) {
      req.context.authSkipped = true;
      return next();
    }

    totalAttempts++;

    const result = await authenticate(req, mergedConfig);

    // Emit auth event
    try {
      const bus = getEventBus();
      const event: AuthAttemptEvent = {
        timestamp: new Date().toISOString(),
        strategy: result.strategy ?? 'unknown',
        success: result.authenticated,
        requestId: req.requestId,
        ...(result.userId !== undefined && { userId: result.userId }),
        ...(req.ip !== undefined && { ip: req.ip }),
        ...(result.error !== undefined && { error: result.error }),
      };
      bus.emitSync('auth.attempt', event);
    } catch {
      // Event bus may not be initialized
    }

    if (!result.authenticated) {
      totalFailures++;
      const strategy = result.strategy ?? 'unknown';
      failuresByStrategy.set(strategy, (failuresByStrategy.get(strategy) ?? 0) + 1);

      log.debug('Authentication failed', {
        strategy: result.strategy,
        path: req.path,
        ip: req.ip,
        error: result.error,
        requestId: req.requestId,
      });

      return authErrorResponse(
        ErrorCodes.UNAUTHORIZED,
        result.error ?? 'Authentication required',
        req.requestId,
      );
    }

    totalSuccesses++;

    // Populate request with auth context
    if (!result.userId) {
      totalFailures++;
      return authErrorResponse(
        ErrorCodes.UNAUTHORIZED,
        'Authentication required',
        req.requestId,
      );
    }
    req.userId = result.userId;
    if (result.tier !== undefined) req.tier = result.tier;
    req.context.authResult = result;
    req.context.authContext = result.authContext;
    req.context.authStrategy = result.strategy;

    log.debug('Authenticated', {
      userId: result.userId,
      strategy: result.strategy,
      tier: result.tier,
      requestId: req.requestId,
    });

    return next();
  };
}

/**
 * Create a permission-enforcement middleware for specific routes.
 *
 * Usage:
 *   gateway.registerRoute('POST', '/api/v1/agent/run', handler, {
 *     middlewares: [requirePermissions(Permission.AGENT_RUN)],
 *   });
 */
export function requirePermissions(...permissions: PermissionValue[]): MiddlewareFn {
  return async (req: GatewayRequest, next: () => Promise<GatewayResponse>) => {
    const authContext = req.context.authContext as AuthContext | undefined;

    if (!authContext) {
      return authErrorResponse(
        ErrorCodes.UNAUTHORIZED,
        'Authentication required',
        req.requestId,
      );
    }

    if (!hasAllPermissions(authContext, permissions)) {
      const missing = permissions.filter((p) => !hasPermission(authContext, p));

      log.debug('Permission denied', {
        userId: authContext.userId,
        required: permissions,
        missing,
        requestId: req.requestId,
      });

      return authErrorResponse(
        ErrorCodes.INSUFFICIENT_PERMISSIONS,
        `Missing permissions: ${missing.join(', ')}`,
        req.requestId,
      );
    }

    return next();
  };
}

/**
 * Create a role-enforcement middleware.
 *
 * Usage:
 *   gateway.registerRoute('GET', '/api/v1/admin/users', handler, {
 *     middlewares: [requireRole('admin')],
 *   });
 */
export function requireRole(minimumRole: Role): MiddlewareFn {
  const roleHierarchy: Record<Role, number> = {
    viewer: 0,
    member: 1,
    admin: 2,
    owner: 3,
    'api-key': 1,
  };

  return async (req: GatewayRequest, next: () => Promise<GatewayResponse>) => {
    const authContext = req.context.authContext as AuthContext | undefined;

    if (!authContext) {
      return authErrorResponse(
        ErrorCodes.UNAUTHORIZED,
        'Authentication required',
        req.requestId,
      );
    }

    const currentLevel = roleHierarchy[authContext.role] ?? 0;
    const requiredLevel = roleHierarchy[minimumRole] ?? 0;

    if (currentLevel < requiredLevel) {
      log.debug('Role insufficient', {
        userId: authContext.userId,
        currentRole: authContext.role,
        requiredRole: minimumRole,
        requestId: req.requestId,
      });

      return authErrorResponse(
        ErrorCodes.INSUFFICIENT_PERMISSIONS,
        `Role '${minimumRole}' or higher required. Current role: '${authContext.role}'`,
        req.requestId,
      );
    }

    return next();
  };
}

/**
 * Create a tier-enforcement middleware.
 *
 * Usage:
 *   gateway.registerRoute('POST', '/api/v1/agent/autonomous', handler, {
 *     middlewares: [requireTier('pro')],
 *   });
 */
export function requireTier(minimumTier: string): MiddlewareFn {
  const tierHierarchy: Record<string, number> = {
    free: 0,
    pro: 1,
    team: 2,
    enterprise: 3,
    internal: 4,
  };

  return async (req: GatewayRequest, next: () => Promise<GatewayResponse>) => {
    const currentTier = req.tier ?? 'free';
    const currentLevel = tierHierarchy[currentTier] ?? 0;
    const requiredLevel = tierHierarchy[minimumTier] ?? 0;

    if (currentLevel < requiredLevel) {
      return {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
        body: {
          success: false,
          error: {
            code: 'UPGRADE_REQUIRED',
            message: `This feature requires '${minimumTier}' tier or higher. Current tier: '${currentTier}'.`,
            details: [{
              code: 'TIER_INSUFFICIENT',
              message: `Upgrade to ${minimumTier} at https://contextos.dev/pricing`,
            }],
            retryable: false,
            documentationUrl: 'https://docs.contextos.dev/pricing',
          },
          meta: {
            requestId: req.requestId,
            timestamp: new Date().toISOString(),
            version: 'v1',
          },
        },
      };
    }

    return next();
  };
}
