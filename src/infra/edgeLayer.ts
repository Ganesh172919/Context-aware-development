/**
 * Edge Performance Layer — CDN-ready response optimization.
 *
 * Provides HTTP response enhancements for production deployments:
 *   - Cache-Control header generation based on content type
 *   - ETag computation for conditional requests (304 Not Modified)
 *   - Response compression hints (Accept-Encoding negotiation)
 *   - CORS configuration per tenant
 *   - Security headers (HSTS, CSP, X-Frame-Options)
 *   - Response timing headers (Server-Timing API)
 *   - CDN purge integration interface
 *
 * Usage:
 *   app.use(createEdgeMiddleware({ cdn: true, security: 'strict' }));
 */

import { createHash } from 'node:crypto';
import { createLogger } from '../core/logging/logger.js';

const log = createLogger('edge-layer');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type SecurityLevel = 'relaxed' | 'standard' | 'strict';

export interface EdgeConfig {
  /** Enable CDN-friendly cache headers. Default: true. */
  cdn?: boolean;
  /** Security header strictness. Default: 'standard'. */
  security?: SecurityLevel;
  /** Default cache max-age in seconds. Default: 0 (no cache). */
  defaultMaxAge?: number;
  /** Enable ETag generation. Default: true. */
  etag?: boolean;
  /** Enable Server-Timing header. Default: true. */
  serverTiming?: boolean;
  /** Allowed CORS origins. Default: ['*']. */
  corsOrigins?: string[];
  /** Enable compression hints. Default: true. */
  compression?: boolean;
}

export interface CachePolicy {
  /** Cache-Control directives. */
  cacheControl: string;
  /** Whether to generate ETag. */
  etag: boolean;
  /** Surrogate-Control for CDN (Fastly, CloudFront, etc.). */
  surrogateControl?: string;
  /** Vary headers for content negotiation. */
  vary: string[];
}

export interface EdgeHeaders {
  [key: string]: string;
}

// ---------------------------------------------------------------------------
// Cache policies by content type
// ---------------------------------------------------------------------------

const CACHE_POLICIES: Record<string, CachePolicy> = {
  'api': {
    cacheControl: 'no-store, no-cache, must-revalidate',
    etag: false,
    vary: ['Authorization', 'Accept'],
  },
  'api-public': {
    cacheControl: 'public, max-age=60, s-maxage=300',
    etag: true,
    surrogateControl: 'max-age=300',
    vary: ['Accept'],
  },
  'static': {
    cacheControl: 'public, max-age=31536000, immutable',
    etag: true,
    surrogateControl: 'max-age=31536000',
    vary: ['Accept-Encoding'],
  },
  'html': {
    cacheControl: 'public, max-age=0, must-revalidate',
    etag: true,
    surrogateControl: 'max-age=60',
    vary: ['Accept-Encoding', 'Accept-Language'],
  },
  'media': {
    cacheControl: 'public, max-age=86400',
    etag: false,
    surrogateControl: 'max-age=604800',
    vary: ['Accept-Encoding'],
  },
};

// ---------------------------------------------------------------------------
// Security headers
// ---------------------------------------------------------------------------

function getSecurityHeaders(level: SecurityLevel): EdgeHeaders {
  const base: EdgeHeaders = {
    'X-Content-Type-Options': 'nosniff',
    'X-DNS-Prefetch-Control': 'off',
    'X-Download-Options': 'noopen',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
  };

  if (level === 'relaxed') {
    return { ...base, 'X-Frame-Options': 'SAMEORIGIN' };
  }

  if (level === 'standard') {
    return {
      ...base,
      'X-Frame-Options': 'SAMEORIGIN',
      'X-XSS-Protection': '0',
      'Strict-Transport-Security': 'max-age=15768000; includeSubDomains',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    };
  }

  // strict
  return {
    ...base,
    'X-Frame-Options': 'DENY',
    'X-XSS-Protection': '0',
    'Strict-Transport-Security': 'max-age=63072000; includeSubDomains; preload',
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' https://fonts.gstatic.com; connect-src 'self'",
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), interest-cohort=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp',
  };
}

// ---------------------------------------------------------------------------
// ETag generation
// ---------------------------------------------------------------------------

export function generateETag(content: string | Buffer): string {
  const hash = createHash('md5').update(content).digest('hex').slice(0, 16);
  return `"${hash}"`;
}

export function isConditionalHit(
  requestETag: string | undefined,
  responseETag: string,
): boolean {
  if (!requestETag) return false;
  return requestETag === responseETag || requestETag === `W/${responseETag}`;
}

// ---------------------------------------------------------------------------
// Server-Timing header builder
// ---------------------------------------------------------------------------

export class ServerTimingBuilder {
  private entries: Array<{ name: string; dur?: number; desc?: string }> = [];

  add(name: string, durationMs?: number, description?: string): this {
    const entry: { name: string; dur?: number; desc?: string } = { name };
    if (durationMs !== undefined) entry.dur = durationMs;
    if (description !== undefined) entry.desc = description;
    this.entries.push(entry);
    return this;
  }

  toString(): string {
    return this.entries
      .map((e) => {
        let s = e.name;
        if (e.dur !== undefined) s += `;dur=${e.dur}`;
        if (e.desc) s += `;desc="${e.desc}"`;
        return s;
      })
      .join(', ');
  }
}

// ---------------------------------------------------------------------------
// CORS header generation
// ---------------------------------------------------------------------------

export function getCORSHeaders(
  origin: string | undefined,
  allowedOrigins: string[],
): EdgeHeaders {
  const headers: EdgeHeaders = {};

  if (allowedOrigins.includes('*')) {
    headers['Access-Control-Allow-Origin'] = '*';
  } else if (origin && allowedOrigins.includes(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Vary'] = 'Origin';
  }

  headers['Access-Control-Allow-Methods'] = 'GET, POST, PUT, PATCH, DELETE, OPTIONS';
  headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization, X-Tenant-ID, X-Request-ID, X-API-Key';
  headers['Access-Control-Max-Age'] = '86400';
  headers['Access-Control-Expose-Headers'] = 'X-Request-ID, X-RateLimit-Limit, X-RateLimit-Remaining, Server-Timing';

  return headers;
}

// ---------------------------------------------------------------------------
// Edge response builder
// ---------------------------------------------------------------------------

export class EdgeResponseBuilder {
  private headers: EdgeHeaders = {};
  private timing = new ServerTimingBuilder();
  private readonly config: Required<EdgeConfig>;

  constructor(config?: EdgeConfig) {
    this.config = {
      cdn: config?.cdn ?? true,
      security: config?.security ?? 'standard',
      defaultMaxAge: config?.defaultMaxAge ?? 0,
      etag: config?.etag ?? true,
      serverTiming: config?.serverTiming ?? true,
      corsOrigins: config?.corsOrigins ?? ['*'],
      compression: config?.compression ?? true,
    };

    // Apply security headers
    Object.assign(this.headers, getSecurityHeaders(this.config.security));
  }

  /**
   * Apply cache policy by content type.
   */
  setCachePolicy(type: keyof typeof CACHE_POLICIES): this {
    const policy = CACHE_POLICIES[type];
    if (!policy) return this;

    this.headers['Cache-Control'] = policy.cacheControl;
    if (policy.surrogateControl && this.config.cdn) {
      this.headers['Surrogate-Control'] = policy.surrogateControl;
    }
    if (policy.vary.length > 0) {
      this.headers['Vary'] = policy.vary.join(', ');
    }

    return this;
  }

  /**
   * Set custom Cache-Control.
   */
  setCacheControl(directives: string): this {
    this.headers['Cache-Control'] = directives;
    return this;
  }

  /**
   * Add ETag based on content.
   */
  setETag(content: string | Buffer): this {
    if (this.config.etag) {
      this.headers['ETag'] = generateETag(content);
    }
    return this;
  }

  /**
   * Apply CORS headers.
   */
  setCORS(requestOrigin?: string): this {
    Object.assign(this.headers, getCORSHeaders(requestOrigin, this.config.corsOrigins));
    return this;
  }

  /**
   * Add Server-Timing entry.
   */
  addTiming(name: string, durationMs?: number, description?: string): this {
    this.timing.add(name, durationMs, description);
    return this;
  }

  /**
   * Set a custom header.
   */
  setHeader(key: string, value: string): this {
    this.headers[key] = value;
    return this;
  }

  /**
   * Build the final set of headers.
   */
  build(): EdgeHeaders {
    const result = { ...this.headers };

    if (this.config.serverTiming) {
      const timingStr = this.timing.toString();
      if (timingStr) result['Server-Timing'] = timingStr;
    }

    return result;
  }
}

// ---------------------------------------------------------------------------
// CDN Purge Interface
// ---------------------------------------------------------------------------

export interface CDNPurgeProvider {
  name: string;
  purgeUrl(url: string): Promise<void>;
  purgeTag(tag: string): Promise<void>;
  purgeAll(): Promise<void>;
}

/**
 * No-op CDN purge provider (for local development).
 */
export class NoopCDNPurgeProvider implements CDNPurgeProvider {
  readonly name = 'noop';

  async purgeUrl(url: string): Promise<void> {
    log.debug('CDN purge URL (noop)', { url });
  }

  async purgeTag(tag: string): Promise<void> {
    log.debug('CDN purge tag (noop)', { tag });
  }

  async purgeAll(): Promise<void> {
    log.debug('CDN purge all (noop)');
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _cdnProvider: CDNPurgeProvider | null = null;

export function getCDNPurgeProvider(): CDNPurgeProvider {
  if (!_cdnProvider) {
    _cdnProvider = new NoopCDNPurgeProvider();
  }
  return _cdnProvider;
}

export function setCDNPurgeProvider(provider: CDNPurgeProvider): void {
  _cdnProvider = provider;
}
