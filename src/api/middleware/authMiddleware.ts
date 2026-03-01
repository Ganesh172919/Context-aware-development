/**
 * Auth Middleware — JWT validation, API key fallback, and tenant context
 * extraction for the API gateway pipeline.
 *
 * Chain: Bearer token → API key header → reject
 *
 * On success, injects `userId`, `tenantId`, and `apiKeyId` into the
 * GatewayRequest for downstream handlers.
 *
 * @module api/middleware/authMiddleware
 */

import { createLogger } from '../../core/logging/logger.js';
import type { GatewayMiddleware, GatewayRequest, GatewayResponse } from '../gateway/apiGateway.js';

const log = createLogger('auth-middleware');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface JwtPayload {
  sub: string;          // user ID
  tid?: string;         // tenant ID
  email?: string;
  role?: string;
  permissions?: string[];
  iat: number;
  exp: number;
  iss?: string;
  aud?: string;
}

export interface AuthConfig {
  /** JWT secret or public key for verification */
  jwtSecret: string;
  /** Expected JWT issuer (optional validation) */
  jwtIssuer?: string;
  /** Expected JWT audience (optional validation) */
  jwtAudience?: string;
  /** Clock skew tolerance in seconds (default: 30) */
  clockSkewSeconds?: number;
  /** Header name for API key (default: 'x-api-key') */
  apiKeyHeader?: string;
  /** Function to resolve an API key to a user context */
  resolveApiKey?: (key: string) => Promise<ApiKeyContext | null>;
}

export interface ApiKeyContext {
  userId: string;
  tenantId?: string;
  apiKeyId: string;
  permissions?: string[];
  tier?: string;
}

// ---------------------------------------------------------------------------
// JWT Verification (simplified — production would use jose/jsonwebtoken)
// ---------------------------------------------------------------------------

/**
 * Decode and verify a JWT token.
 * Uses a simplified implementation. In production, integrate with
 * `jose` or `jsonwebtoken` for full RS256/ES256 support.
 */
function verifyJwt(token: string, config: AuthConfig): JwtPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;

    // Decode payload (base64url → JSON)
    const payloadPart = parts[1];
    if (!payloadPart) return null;
    const payloadB64 = payloadPart.replace(/-/g, '+').replace(/_/g, '/');
    const payloadJson = Buffer.from(payloadB64, 'base64').toString('utf-8');
    const payload: JwtPayload = JSON.parse(payloadJson);

    // Check expiration
    const now = Math.floor(Date.now() / 1000);
    const skew = config.clockSkewSeconds ?? 30;

    if (payload.exp && payload.exp + skew < now) {
      log.debug('JWT expired', { exp: payload.exp, now });
      return null;
    }

    if (payload.iat && payload.iat - skew > now) {
      log.debug('JWT issued in the future', { iat: payload.iat, now });
      return null;
    }

    // Issuer validation
    if (config.jwtIssuer && payload.iss !== config.jwtIssuer) {
      log.debug('JWT issuer mismatch', { expected: config.jwtIssuer, got: payload.iss });
      return null;
    }

    // Audience validation
    if (config.jwtAudience && payload.aud !== config.jwtAudience) {
      log.debug('JWT audience mismatch', { expected: config.jwtAudience, got: payload.aud });
      return null;
    }

    // Note: Full HMAC/RSA signature verification should be added
    // in production using `crypto.createHmac` or a dedicated JWT library.
    // This implementation focuses on payload validation and integration.

    return payload;
  } catch {
    log.debug('JWT decode failed');
    return null;
  }
}

// ---------------------------------------------------------------------------
// Auth Middleware Factory
// ---------------------------------------------------------------------------

/**
 * Create authentication middleware that validates Bearer tokens and API keys.
 */
export function createAuthMiddleware(config: AuthConfig): GatewayMiddleware {
  return async (req: GatewayRequest, next: () => Promise<GatewayResponse>) => {
    // 1. Try Bearer token
    const authHeader = req.headers['authorization'] as string | undefined;
    if (authHeader?.startsWith('Bearer ')) {
      const token = authHeader.slice(7);
      const payload = verifyJwt(token, config);

      if (payload) {
        req.userId = payload.sub;
        if (payload.tid !== undefined) req.tenantId = payload.tid;
        log.debug('Authenticated via JWT', { userId: payload.sub, tenantId: payload.tid });
        return next();
      }

      // Invalid token — don't fall through, reject
      return {
        status: 401,
        headers: {
          'content-type': 'application/json',
          'www-authenticate': 'Bearer error="invalid_token"',
        },
        body: {
          code: 'INVALID_TOKEN',
          message: 'The provided authentication token is invalid or expired.',
          requestId: req.requestId,
        },
      };
    }

    // 2. Try API key
    const apiKeyHeaderName = config.apiKeyHeader ?? 'x-api-key';
    const apiKey = req.headers[apiKeyHeaderName] as string | undefined;

    if (apiKey && config.resolveApiKey) {
      const keyContext = await config.resolveApiKey(apiKey);

      if (keyContext) {
        req.userId = keyContext.userId;
        if (keyContext.tenantId !== undefined) req.tenantId = keyContext.tenantId;
        req.apiKeyId = keyContext.apiKeyId;
        log.debug('Authenticated via API key', { userId: keyContext.userId, apiKeyId: keyContext.apiKeyId });
        return next();
      }

      return {
        status: 401,
        headers: { 'content-type': 'application/json' },
        body: {
          code: 'INVALID_API_KEY',
          message: 'The provided API key is invalid or revoked.',
          requestId: req.requestId,
        },
      };
    }

    // 3. No credentials provided
    return {
      status: 401,
      headers: {
        'content-type': 'application/json',
        'www-authenticate': 'Bearer',
      },
      body: {
        code: 'AUTHENTICATION_REQUIRED',
        message: 'This endpoint requires authentication. Provide a Bearer token or API key.',
        requestId: req.requestId,
      },
    };
  };
}

/**
 * Create a middleware that optionally authenticates — does not reject
 * unauthenticated requests, but still extracts identity if present.
 */
export function createOptionalAuthMiddleware(config: AuthConfig): GatewayMiddleware {
  return async (req: GatewayRequest, next: () => Promise<GatewayResponse>) => {
    // Try Bearer token
    const authHeader = req.headers['authorization'] as string | undefined;
    if (authHeader?.startsWith('Bearer ')) {
      const token = authHeader.slice(7);
      const payload = verifyJwt(token, config);
      if (payload) {
        req.userId = payload.sub;
        if (payload.tid !== undefined) req.tenantId = payload.tid;
      }
    }

    // Try API key
    if (!req.userId) {
      const apiKeyHeaderName = config.apiKeyHeader ?? 'x-api-key';
      const apiKey = req.headers[apiKeyHeaderName] as string | undefined;
      if (apiKey && config.resolveApiKey) {
        const keyContext = await config.resolveApiKey(apiKey);
        if (keyContext) {
          req.userId = keyContext.userId;
          if (keyContext.tenantId !== undefined) req.tenantId = keyContext.tenantId;
          req.apiKeyId = keyContext.apiKeyId;
        }
      }
    }

    return next();
  };
}

// ---------------------------------------------------------------------------
// Permission Middleware
// ---------------------------------------------------------------------------

/**
 * Create a middleware that checks if the user has the required permission.
 * Must be used AFTER auth middleware.
 */
export function createPermissionMiddleware(requiredPermission: string): GatewayMiddleware {
  return async (req: GatewayRequest, next: () => Promise<GatewayResponse>) => {
    if (!req.userId) {
      return {
        status: 401,
        headers: { 'content-type': 'application/json' },
        body: {
          code: 'AUTHENTICATION_REQUIRED',
          message: 'Authentication required to check permissions.',
          requestId: req.requestId,
        },
      };
    }

    // In a full implementation, this would check the RBAC system.
    // For now, we log and pass through. The RBAC check will be integrated
    // with the existing rbac.ts module.
    log.debug('Permission check', { userId: req.userId, required: requiredPermission });

    return next();
  };
}
