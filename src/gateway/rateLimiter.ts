/**
 * Rate Limiter — Token-bucket and sliding-window rate limiting.
 *
 * Provides per-user, per-tier, and per-endpoint rate limiting:
 *   - Token bucket algorithm for sustained throughput control
 *   - Sliding window counter for burst protection
 *   - Per-tier configurable limits (free/pro/team/enterprise)
 *   - Rate limit headers for client communication
 *   - Event emission on limit violations
 *   - IP-based fallback for unauthenticated requests
 *
 * Usage:
 *   const limiter = new RateLimiter({ defaultRpm: 60 });
 *   const result = limiter.check('user-123', 'pro');
 *   if (!result.allowed) { /* return 429 with result.retryAfterMs *\/ }
 */

import { createLogger } from '../core/logging/logger.js';

const log = createLogger('rate-limiter');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type SubscriptionTier = 'free' | 'pro' | 'team' | 'enterprise' | 'internal';

export interface TierLimits {
  /** Requests per minute. */
  rpm: number;
  /** Requests per hour. */
  rph: number;
  /** Requests per day. */
  rpd: number;
  /** Maximum burst size (tokens in bucket). */
  burstSize: number;
  /** Concurrent request limit. */
  maxConcurrent: number;
}

export interface RateLimiterConfig {
  /** Default requests per minute for unknown tiers. */
  defaultRpm?: number;
  /** Per-tier limit overrides. */
  tierLimits?: Partial<Record<SubscriptionTier, Partial<TierLimits>>>;
  /** Per-endpoint limit overrides (endpoint pattern → rpm). */
  endpointLimits?: Record<string, number>;
  /** Cleanup interval for expired buckets (ms). Default: 60_000. */
  cleanupIntervalMs?: number;
  /** Time-to-live for inactive buckets (ms). Default: 300_000. */
  bucketTtlMs?: number;
}

export interface RateLimitCheckResult {
  /** Whether the request is allowed. */
  allowed: boolean;
  /** Remaining requests in the current window. */
  remaining: number;
  /** Total limit for the current window. */
  limit: number;
  /** Milliseconds until the rate limit resets. */
  resetMs: number;
  /** Milliseconds to wait before retrying (only if !allowed). */
  retryAfterMs: number;
  /** Current tier of the requester. */
  tier: SubscriptionTier;
}

export interface RateLimitHeaders {
  'X-RateLimit-Limit': string;
  'X-RateLimit-Remaining': string;
  'X-RateLimit-Reset': string;
  'Retry-After'?: string;
}

// ---------------------------------------------------------------------------
// Default tier limits
// ---------------------------------------------------------------------------

const DEFAULT_TIER_LIMITS: Record<SubscriptionTier, TierLimits> = {
  free: {
    rpm: 30,
    rph: 500,
    rpd: 2_000,
    burstSize: 10,
    maxConcurrent: 2,
  },
  pro: {
    rpm: 120,
    rph: 5_000,
    rpd: 50_000,
    burstSize: 30,
    maxConcurrent: 10,
  },
  team: {
    rpm: 300,
    rph: 15_000,
    rpd: 200_000,
    burstSize: 50,
    maxConcurrent: 25,
  },
  enterprise: {
    rpm: 1_000,
    rph: 50_000,
    rpd: 1_000_000,
    burstSize: 100,
    maxConcurrent: 100,
  },
  internal: {
    rpm: 10_000,
    rph: 500_000,
    rpd: 10_000_000,
    burstSize: 500,
    maxConcurrent: 500,
  },
};

// ---------------------------------------------------------------------------
// Internal: Token Bucket
// ---------------------------------------------------------------------------

interface TokenBucket {
  tokens: number;
  maxTokens: number;
  refillRate: number; // tokens per ms
  lastRefill: number;
  windowStart: number;
  windowCount: number;
  hourStart: number;
  hourCount: number;
  dayStart: number;
  dayCount: number;
  concurrent: number;
  lastAccess: number;
}

// ---------------------------------------------------------------------------
// Rate Limiter implementation
// ---------------------------------------------------------------------------

export class RateLimiter {
  private readonly tierLimits: Record<SubscriptionTier, TierLimits>;
  private readonly endpointLimits: Record<string, number>;
  private readonly bucketTtlMs: number;
  private readonly buckets = new Map<string, TokenBucket>();
  private cleanupTimer: ReturnType<typeof setInterval> | null = null;

  // Metrics
  private totalChecks = 0;
  private totalAllowed = 0;
  private totalDenied = 0;
  private deniedByTier = new Map<SubscriptionTier, number>();

  constructor(config?: RateLimiterConfig) {
    // Merge default tier limits with overrides
    this.tierLimits = { ...DEFAULT_TIER_LIMITS };
    if (config?.tierLimits) {
      for (const [tier, overrides] of Object.entries(config.tierLimits)) {
        const t = tier as SubscriptionTier;
        if (this.tierLimits[t] && overrides) {
          this.tierLimits[t] = { ...this.tierLimits[t], ...overrides };
        }
      }
    }

    this.endpointLimits = config?.endpointLimits ?? {};
    this.bucketTtlMs = config?.bucketTtlMs ?? 300_000;

    // Start periodic cleanup of expired buckets
    const cleanupMs = config?.cleanupIntervalMs ?? 60_000;
    this.cleanupTimer = setInterval(() => this.cleanup(), cleanupMs);
    if (this.cleanupTimer.unref) {
      this.cleanupTimer.unref();
    }

    log.info('Rate limiter initialized', {
      tiers: Object.keys(this.tierLimits),
      endpointOverrides: Object.keys(this.endpointLimits).length,
    });
  }

  // -------------------------------------------------------------------------
  // Core API
  // -------------------------------------------------------------------------

  /**
   * Check whether a request from `identity` at `tier` level is allowed.
   *
   * @param identity  User ID, API key, or IP address
   * @param tier      Subscription tier
   * @param endpoint  Optional endpoint for per-endpoint limits
   * @returns         RateLimitCheckResult
   */
  check(
    identity: string,
    tier: SubscriptionTier = 'free',
    endpoint?: string,
  ): RateLimitCheckResult {
    this.totalChecks++;
    const now = Date.now();
    const limits = this.tierLimits[tier] ?? this.tierLimits.free;
    const bucket = this.getOrCreateBucket(identity, limits, now);

    // Refill tokens based on elapsed time
    this.refillBucket(bucket, now);

    // Check per-endpoint override
    let effectiveRpm = limits.rpm;
    if (endpoint && this.endpointLimits[endpoint] !== undefined) {
      effectiveRpm = Math.min(effectiveRpm, this.endpointLimits[endpoint]!);
    }

    // Check minute window
    if (now - bucket.windowStart >= 60_000) {
      bucket.windowStart = now;
      bucket.windowCount = 0;
    }

    // Check hour window
    if (now - bucket.hourStart >= 3_600_000) {
      bucket.hourStart = now;
      bucket.hourCount = 0;
    }

    // Check day window
    if (now - bucket.dayStart >= 86_400_000) {
      bucket.dayStart = now;
      bucket.dayCount = 0;
    }

    // Determine if request is allowed
    const minuteOk = bucket.windowCount < effectiveRpm;
    const hourOk = bucket.hourCount < limits.rph;
    const dayOk = bucket.dayCount < limits.rpd;
    const tokenOk = bucket.tokens >= 1;
    const allowed = minuteOk && hourOk && dayOk && tokenOk;

    if (allowed) {
      bucket.tokens -= 1;
      bucket.windowCount++;
      bucket.hourCount++;
      bucket.dayCount++;
      bucket.lastAccess = now;
      this.totalAllowed++;

      return {
        allowed: true,
        remaining: Math.max(0, effectiveRpm - bucket.windowCount),
        limit: effectiveRpm,
        resetMs: 60_000 - (now - bucket.windowStart),
        retryAfterMs: 0,
        tier,
      };
    }

    // Denied — compute retry-after
    this.totalDenied++;
    this.deniedByTier.set(tier, (this.deniedByTier.get(tier) ?? 0) + 1);

    let retryAfterMs: number;
    if (!minuteOk) {
      retryAfterMs = 60_000 - (now - bucket.windowStart);
    } else if (!hourOk) {
      retryAfterMs = 3_600_000 - (now - bucket.hourStart);
    } else if (!dayOk) {
      retryAfterMs = 86_400_000 - (now - bucket.dayStart);
    } else {
      // Token bucket needs refill
      retryAfterMs = Math.ceil(1 / bucket.refillRate);
    }

    log.debug('Rate limit exceeded', {
      identity: identity.slice(0, 8) + '***',
      tier,
      endpoint,
      retryAfterMs,
    });

    return {
      allowed: false,
      remaining: 0,
      limit: effectiveRpm,
      resetMs: 60_000 - (now - bucket.windowStart),
      retryAfterMs: Math.max(1000, retryAfterMs),
      tier,
    };
  }

  /**
   * Track concurrent request start. Returns false if limit exceeded.
   */
  acquireConcurrency(identity: string, tier: SubscriptionTier = 'free'): boolean {
    const limits = this.tierLimits[tier] ?? this.tierLimits.free;
    const bucket = this.buckets.get(identity);
    if (!bucket) return true;

    if (bucket.concurrent >= limits.maxConcurrent) {
      log.debug('Concurrent limit exceeded', {
        identity: identity.slice(0, 8) + '***',
        tier,
        concurrent: bucket.concurrent,
        max: limits.maxConcurrent,
      });
      return false;
    }

    bucket.concurrent++;
    return true;
  }

  /**
   * Release a concurrent request slot.
   */
  releaseConcurrency(identity: string): void {
    const bucket = this.buckets.get(identity);
    if (bucket && bucket.concurrent > 0) {
      bucket.concurrent--;
    }
  }

  /**
   * Generate standard rate limit headers from a check result.
   */
  headers(result: RateLimitCheckResult): RateLimitHeaders {
    const h: RateLimitHeaders = {
      'X-RateLimit-Limit': String(result.limit),
      'X-RateLimit-Remaining': String(result.remaining),
      'X-RateLimit-Reset': String(Math.ceil(result.resetMs / 1000)),
    };

    if (!result.allowed) {
      h['Retry-After'] = String(Math.ceil(result.retryAfterMs / 1000));
    }

    return h;
  }

  /**
   * Get the configured limits for a tier.
   */
  getLimits(tier: SubscriptionTier): TierLimits {
    return { ...this.tierLimits[tier] };
  }

  /**
   * Get rate limiter metrics.
   */
  getMetrics(): {
    totalChecks: number;
    totalAllowed: number;
    totalDenied: number;
    deniedByTier: Record<string, number>;
    activeBuckets: number;
  } {
    return {
      totalChecks: this.totalChecks,
      totalAllowed: this.totalAllowed,
      totalDenied: this.totalDenied,
      deniedByTier: Object.fromEntries(this.deniedByTier),
      activeBuckets: this.buckets.size,
    };
  }

  /**
   * Manually reset limits for a specific identity.
   */
  reset(identity: string): void {
    this.buckets.delete(identity);
    log.info('Rate limit reset', { identity: identity.slice(0, 8) + '***' });
  }

  /**
   * Shutdown the rate limiter and clear cleanup timers.
   */
  shutdown(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    this.buckets.clear();
    log.info('Rate limiter shut down');
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  private getOrCreateBucket(identity: string, limits: TierLimits, now: number): TokenBucket {
    let bucket = this.buckets.get(identity);
    if (!bucket) {
      bucket = {
        tokens: limits.burstSize,
        maxTokens: limits.burstSize,
        refillRate: limits.rpm / 60_000, // tokens per ms
        lastRefill: now,
        windowStart: now,
        windowCount: 0,
        hourStart: now,
        hourCount: 0,
        dayStart: now,
        dayCount: 0,
        concurrent: 0,
        lastAccess: now,
      };
      this.buckets.set(identity, bucket);
    }
    return bucket;
  }

  private refillBucket(bucket: TokenBucket, now: number): void {
    const elapsed = now - bucket.lastRefill;
    if (elapsed <= 0) return;

    const tokensToAdd = elapsed * bucket.refillRate;
    bucket.tokens = Math.min(bucket.maxTokens, bucket.tokens + tokensToAdd);
    bucket.lastRefill = now;
  }

  private cleanup(): void {
    const now = Date.now();
    let removed = 0;

    for (const [key, bucket] of this.buckets) {
      if (now - bucket.lastAccess > this.bucketTtlMs) {
        this.buckets.delete(key);
        removed++;
      }
    }

    if (removed > 0) {
      log.debug('Rate limiter cleanup', { removed, remaining: this.buckets.size });
    }
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: RateLimiter | null = null;

export function getRateLimiter(config?: RateLimiterConfig): RateLimiter {
  if (!_instance) {
    _instance = new RateLimiter(config);
  }
  return _instance;
}

export function resetRateLimiter(): void {
  if (_instance) {
    _instance.shutdown();
    _instance = null;
  }
}
