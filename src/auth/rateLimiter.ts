/**
 * Token Bucket Rate Limiter
 *
 * Implements a sliding-window token bucket algorithm for rate limiting.
 *
 * Features:
 *  - Per-key limiting (user ID, API key, IP, or combined)
 *  - Configurable window size, max requests, burst multiplier
 *  - Returns standard Retry-After information
 *  - Automatic bucket cleanup for expired entries
 *  - Thread-safe (single-threaded Node, but async-safe)
 */
import { RateLimitError, ErrorCode } from '../core/errors/appError.js';
import { createLogger } from '../core/logging/logger.js';

const log = createLogger('rate-limiter');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface RateLimitConfig {
  /** Window duration in milliseconds. Default: 60000 (1 minute). */
  windowMs: number;
  /** Maximum requests per window. */
  maxRequests: number;
  /** Burst multiplier above maxRequests (temporary spikes). Default: 1.5. */
  burstMultiplier: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  limit: number;
  resetMs: number;
  retryAfterMs?: number;
}

interface TokenBucket {
  tokens: number;
  lastRefill: number;
  windowStart: number;
  requestCount: number;
}

// ---------------------------------------------------------------------------
// Rate Limiter
// ---------------------------------------------------------------------------

export class RateLimiter {
  private readonly config: RateLimitConfig;
  private readonly buckets: Map<string, TokenBucket> = new Map();
  private cleanupTimer: ReturnType<typeof setInterval> | null = null;

  constructor(config?: Partial<RateLimitConfig>) {
    this.config = {
      windowMs: config?.windowMs ?? 60_000,
      maxRequests: config?.maxRequests ?? 100,
      burstMultiplier: config?.burstMultiplier ?? 1.5,
    };
  }

  /**
   * Check if a request is allowed for the given key.
   * Does NOT consume a token — use `consume()` for that.
   */
  check(key: string): RateLimitResult {
    const bucket = this.getOrCreateBucket(key);
    this.refillBucket(bucket);

    const burstLimit = Math.floor(this.config.maxRequests * this.config.burstMultiplier);
    const allowed = bucket.tokens > 0;
    const remaining = Math.max(0, Math.floor(bucket.tokens));
    const resetMs = bucket.windowStart + this.config.windowMs - Date.now();

    const result: RateLimitResult = {
      allowed,
      remaining,
      limit: this.config.maxRequests,
      resetMs: Math.max(0, resetMs),
    };
    if (!allowed) result.retryAfterMs = Math.max(0, resetMs);
    return result;
  }

  /**
   * Consume a token for the given key. Returns the result and whether it was allowed.
   * Throws RateLimitError if the key has exceeded its limit.
   */
  consume(key: string): RateLimitResult {
    const bucket = this.getOrCreateBucket(key);
    this.refillBucket(bucket);

    const result = this.check(key);

    if (!result.allowed) {
      log.debug('Rate limit exceeded', { key, remaining: result.remaining });
      return result;
    }

    bucket.tokens -= 1;
    bucket.requestCount += 1;

    return {
      ...result,
      remaining: Math.max(0, Math.floor(bucket.tokens)),
    };
  }

  /**
   * Consume a token and throw if rate limited.
   */
  consumeOrThrow(key: string): RateLimitResult {
    const result = this.consume(key);
    if (!result.allowed) {
      throw new RateLimitError(result.retryAfterMs ?? this.config.windowMs, {
        code: ErrorCode.RATE_LIMIT_EXCEEDED,
      });
    }
    return result;
  }

  /**
   * Get rate limit headers for HTTP responses.
   */
  getHeaders(result: RateLimitResult): Record<string, string> {
    const headers: Record<string, string> = {
      'X-RateLimit-Limit': String(result.limit),
      'X-RateLimit-Remaining': String(result.remaining),
      'X-RateLimit-Reset': String(Math.ceil(result.resetMs / 1000)),
    };

    if (result.retryAfterMs !== undefined) {
      headers['Retry-After'] = String(Math.ceil(result.retryAfterMs / 1000));
    }

    return headers;
  }

  /**
   * Reset the bucket for a key (useful after subscription upgrade).
   */
  resetKey(key: string): void {
    this.buckets.delete(key);
  }

  /**
   * Get current usage stats for a key.
   */
  getUsage(key: string): { requestCount: number; remaining: number } | null {
    const bucket = this.buckets.get(key);
    if (!bucket) return null;
    this.refillBucket(bucket);
    return {
      requestCount: bucket.requestCount,
      remaining: Math.max(0, Math.floor(bucket.tokens)),
    };
  }

  /**
   * Start automatic cleanup of expired buckets.
   */
  startCleanup(intervalMs = 60_000): void {
    this.stopCleanup();
    this.cleanupTimer = setInterval(() => {
      this.cleanup();
    }, intervalMs);
    // Don't prevent process exit
    if (this.cleanupTimer.unref) this.cleanupTimer.unref();
  }

  /**
   * Stop automatic cleanup.
   */
  stopCleanup(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
  }

  /**
   * Remove expired buckets.
   */
  cleanup(): number {
    const now = Date.now();
    let removed = 0;
    for (const [key, bucket] of this.buckets.entries()) {
      if (now - bucket.lastRefill > this.config.windowMs * 2) {
        this.buckets.delete(key);
        removed++;
      }
    }
    return removed;
  }

  /**
   * Total number of tracked keys.
   */
  get size(): number {
    return this.buckets.size;
  }

  // -------------------------------------------------------------------------
  // Internal
  // -------------------------------------------------------------------------

  private getOrCreateBucket(key: string): TokenBucket {
    let bucket = this.buckets.get(key);
    if (!bucket) {
      const burstLimit = Math.floor(this.config.maxRequests * this.config.burstMultiplier);
      bucket = {
        tokens: burstLimit,
        lastRefill: Date.now(),
        windowStart: Date.now(),
        requestCount: 0,
      };
      this.buckets.set(key, bucket);
    }
    return bucket;
  }

  private refillBucket(bucket: TokenBucket): void {
    const now = Date.now();
    const elapsed = now - bucket.lastRefill;

    if (elapsed <= 0) return;

    const burstLimit = Math.floor(this.config.maxRequests * this.config.burstMultiplier);

    // Calculate tokens to add based on elapsed time
    const refillRate = this.config.maxRequests / this.config.windowMs;
    const tokensToAdd = elapsed * refillRate;

    bucket.tokens = Math.min(burstLimit, bucket.tokens + tokensToAdd);
    bucket.lastRefill = now;

    // Reset window if expired
    if (now - bucket.windowStart >= this.config.windowMs) {
      bucket.windowStart = now;
      bucket.requestCount = 0;
    }
  }
}

// ---------------------------------------------------------------------------
// Pre-configured limiters per tier
// ---------------------------------------------------------------------------

export function createTierLimiter(tier: 'free' | 'pro' | 'team' | 'enterprise'): RateLimiter {
  const configs: Record<string, Partial<RateLimitConfig>> = {
    free: { windowMs: 60_000, maxRequests: 20, burstMultiplier: 1.2 },
    pro: { windowMs: 60_000, maxRequests: 100, burstMultiplier: 1.5 },
    team: { windowMs: 60_000, maxRequests: 300, burstMultiplier: 2.0 },
    enterprise: { windowMs: 60_000, maxRequests: 1000, burstMultiplier: 3.0 },
  };
  return new RateLimiter(configs[tier]);
}

// ---------------------------------------------------------------------------
// Build a compound key from request context
// ---------------------------------------------------------------------------

export function buildRateLimitKey(parts: {
  userId?: string;
  apiKeyId?: string;
  ip?: string;
  endpoint?: string;
}): string {
  const segments: string[] = [];
  if (parts.userId) segments.push(`u:${parts.userId}`);
  if (parts.apiKeyId) segments.push(`k:${parts.apiKeyId}`);
  if (parts.ip) segments.push(`ip:${parts.ip}`);
  if (parts.endpoint) segments.push(`ep:${parts.endpoint}`);
  return segments.join('|');
}
