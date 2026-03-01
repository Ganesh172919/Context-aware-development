/**
 * CORS Policy — Configurable Cross-Origin Resource Sharing policy
 * with origin allowlisting, credential support, and preflight caching.
 *
 * @module api/gateway/corsPolicy
 */

import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('cors-policy');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface CorsConfig {
  /** Allowed origins. Use ['*'] or specific domains. Supports regex patterns. */
  allowedOrigins: Array<string | RegExp>;
  /** Allowed HTTP methods */
  allowedMethods: string[];
  /** Allowed request headers */
  allowedHeaders: string[];
  /** Headers to expose to the client */
  exposedHeaders: string[];
  /** Allow credentials (cookies, auth headers) */
  allowCredentials: boolean;
  /** Preflight cache duration in seconds */
  maxAgeSeconds: number;
}

const DEFAULT_CORS_CONFIG: CorsConfig = {
  allowedOrigins: ['*'],
  allowedMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD'],
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'X-API-Key',
    'X-Request-ID',
    'X-Tenant-ID',
    'Accept',
    'Origin',
  ],
  exposedHeaders: [
    'X-Request-ID',
    'X-Response-Time',
    'X-RateLimit-Limit',
    'X-RateLimit-Remaining',
    'X-RateLimit-Reset',
    'Deprecation',
    'Sunset',
  ],
  allowCredentials: true,
  maxAgeSeconds: 86400, // 24 hours
};

// ---------------------------------------------------------------------------
// CORS Policy
// ---------------------------------------------------------------------------

export class CorsPolicy {
  private config: CorsConfig;

  constructor(config?: Partial<CorsConfig>) {
    this.config = { ...DEFAULT_CORS_CONFIG, ...config };
  }

  /** Check if an origin is allowed by the policy. */
  isOriginAllowed(origin: string | undefined): boolean {
    if (!origin) return false;

    for (const allowed of this.config.allowedOrigins) {
      if (allowed === '*') return true;
      if (typeof allowed === 'string' && allowed === origin) return true;
      if (allowed instanceof RegExp && allowed.test(origin)) return true;
    }

    return false;
  }

  /** Generate CORS headers for a given origin. */
  getHeaders(origin: string | undefined): Record<string, string> {
    const headers: Record<string, string> = {};

    if (!origin) return headers;

    if (this.isOriginAllowed(origin)) {
      // When credentials are used, we cannot return '*' — must echo the specific origin
      headers['access-control-allow-origin'] =
        this.config.allowCredentials ? origin : (this.config.allowedOrigins.includes('*') ? '*' : origin);

      headers['access-control-allow-methods'] = this.config.allowedMethods.join(', ');
      headers['access-control-allow-headers'] = this.config.allowedHeaders.join(', ');
      headers['access-control-expose-headers'] = this.config.exposedHeaders.join(', ');

      if (this.config.allowCredentials) {
        headers['access-control-allow-credentials'] = 'true';
      }

      headers['access-control-max-age'] = String(this.config.maxAgeSeconds);
    } else {
      log.warn(`CORS: Rejected origin '${origin}'`);
    }

    return headers;
  }

  /** Generate preflight response (204 No Content + CORS headers). */
  getPreflightResponse(origin: string | undefined): {
    status: number;
    headers: Record<string, string>;
    body: null;
  } {
    return {
      status: this.isOriginAllowed(origin) ? 204 : 403,
      headers: this.getHeaders(origin),
      body: null,
    };
  }

  /** Update the CORS configuration at runtime. */
  updateConfig(updates: Partial<CorsConfig>): void {
    this.config = { ...this.config, ...updates };
    log.debug('CORS policy updated', { origins: this.config.allowedOrigins.length });
  }

  /** Get current configuration (for debugging). */
  getConfig(): Readonly<CorsConfig> {
    return { ...this.config };
  }
}

// ---------------------------------------------------------------------------
// Presets
// ---------------------------------------------------------------------------

/** Permissive CORS for development. */
export function createDevCorsPolicy(): CorsPolicy {
  return new CorsPolicy({
    allowedOrigins: ['*'],
    allowCredentials: false,
    maxAgeSeconds: 0,
  });
}

/** Restrictive CORS for production. */
export function createProductionCorsPolicy(allowedOrigins: string[]): CorsPolicy {
  return new CorsPolicy({
    allowedOrigins,
    allowCredentials: true,
    maxAgeSeconds: 86400,
  });
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: CorsPolicy | null = null;

export function getCorsPolicy(config?: Partial<CorsConfig>): CorsPolicy {
  if (!_instance) {
    _instance = new CorsPolicy(config);
  }
  return _instance;
}

export function resetCorsPolicy(): void {
  _instance = null;
}
