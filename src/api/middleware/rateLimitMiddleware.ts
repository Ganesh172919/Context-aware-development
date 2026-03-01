/**
 * Rate Limit Middleware — Tiered rate limiting with sliding window
 * counters, per-user and per-IP tracking, and subscription-tier-aware limits.
 *
 * Strategy:
 *   1. Identify client (user ID > API key > IP)
 *   2. Lookup tier limit (free: 100/hr, pro: 5000/hr, etc.)
 *   3. Check sliding window counter
 *   4. Return 429 with Retry-After if exceeded
 *
 * @module api/middleware/rateLimitMiddleware
 */

import { createLogger } from '../../core/logging/logger.js';
import type { GatewayMiddleware, GatewayRequest, GatewayResponse } from '../gateway/apiGateway.js';

const log = createLogger('rate-limit-middleware');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface RateLimitTier {
  /** Requests allowed per window */
  maxRequests: number;
  /** Window size in milliseconds */
  windowMs: number;
}

export interface RateLimitConfig {
  /** Tier-based limits */
  tiers: Record<string, RateLimitTier>;
  /** Default tier for unauthenticated or unresolved users */
  defaultTier: string;
  /** Function to resolve a user's tier */
  resolveTier?: (userId: string) => Promise<string>;
  /** Include rate limit headers in every response */
  includeHeaders?: boolean;
  /** Skip rate limiting for certain paths */
  skipPaths?: string[];
}

interface SlidingWindowEntry {
  timestamps: number[];
  tier: string;
}

// ---------------------------------------------------------------------------
// Default Tier Configuration
// ---------------------------------------------------------------------------

export const DEFAULT_RATE_LIMIT_TIERS: Record<string, RateLimitTier> = {
  anonymous: { maxRequests: 60, windowMs: 3600_000 },      // 60/hr
  free:      { maxRequests: 100, windowMs: 3600_000 },      // 100/hr
  pro:       { maxRequests: 5_000, windowMs: 3600_000 },    // 5,000/hr
  team:      { maxRequests: 50_000, windowMs: 3600_000 },   // 50,000/hr
  enterprise:{ maxRequests: 500_000, windowMs: 3600_000 },  // 500,000/hr
};

// ---------------------------------------------------------------------------
// In-Memory Sliding Window Store
// ---------------------------------------------------------------------------

class SlidingWindowStore {
  private windows = new Map<string, SlidingWindowEntry>();
  private cleanupIntervalId: ReturnType<typeof setInterval> | null = null;

  constructor() {
    // Periodic cleanup of expired entries
    this.cleanupIntervalId = setInterval(() => this.cleanup(), 60_000);
  }

  /** Record a request and return the current count within the window. */
  record(key: string, windowMs: number, tier: string): { count: number; oldestTimestamp: number } {
    const now = Date.now();
    const cutoff = now - windowMs;

    let entry = this.windows.get(key);
    if (!entry) {
      entry = { timestamps: [], tier };
      this.windows.set(key, entry);
    }

    // Prune expired timestamps
    entry.timestamps = entry.timestamps.filter((t) => t > cutoff);
    entry.tier = tier;

    // Record new request
    entry.timestamps.push(now);

    return {
      count: entry.timestamps.length,
      oldestTimestamp: entry.timestamps[0] ?? now,
    };
  }

  /** Get current count without recording. */
  peek(key: string, windowMs: number): number {
    const entry = this.windows.get(key);
    if (!entry) return 0;

    const cutoff = Date.now() - windowMs;
    return entry.timestamps.filter((t) => t > cutoff).length;
  }

  /** Clean up expired entries. */
  private cleanup(): void {
    const now = Date.now();
    for (const [key, entry] of this.windows) {
      // If all timestamps are older than the largest possible window (1hr), remove
      if (entry.timestamps.every((t) => t < now - 3_600_000)) {
        this.windows.delete(key);
      }
    }
  }

  /** Stop periodic cleanup. */
  destroy(): void {
    if (this.cleanupIntervalId) {
      clearInterval(this.cleanupIntervalId);
      this.cleanupIntervalId = null;
    }
  }

  /** Get store stats for monitoring. */
  getStats(): { keys: number; totalTimestamps: number } {
    let totalTimestamps = 0;
    for (const entry of this.windows.values()) {
      totalTimestamps += entry.timestamps.length;
    }
    return { keys: this.windows.size, totalTimestamps };
  }
}

// ---------------------------------------------------------------------------
// Rate Limit Middleware Factory
// ---------------------------------------------------------------------------

/**
 * Create rate-limiting middleware with tiered limits and sliding window counters.
 */
export function createRateLimitMiddleware(config: RateLimitConfig): GatewayMiddleware {
  const store = new SlidingWindowStore();
  const includeHeaders = config.includeHeaders ?? true;

  return async (req: GatewayRequest, next: () => Promise<GatewayResponse>) => {
    // Check if path should be skipped
    if (config.skipPaths?.some((p) => req.path.startsWith(p))) {
      return next();
    }

    // Identify client
    const clientKey = req.userId ?? req.apiKeyId ?? req.ip ?? 'unknown';

    // Resolve tier
    let tier = config.defaultTier;
    if (req.userId && config.resolveTier) {
      try {
        tier = await config.resolveTier(req.userId);
      } catch (err) {
        log.warn('Failed to resolve rate limit tier', { userId: req.userId, error: err });
      }
    } else if (!req.userId) {
      tier = 'anonymous';
    }

    // Get tier limits
    const limits = config.tiers[tier] ?? config.tiers[config.defaultTier];
    if (!limits) {
      log.error(`Rate limit tier '${tier}' not configured`);
      return next(); // fail open if misconfigured
    }

    // Check rate limit
    const { count, oldestTimestamp } = store.record(clientKey, limits.windowMs, tier);

    if (count > limits.maxRequests) {
      const resetTime = oldestTimestamp + limits.windowMs;
      const retryAfterSeconds = Math.ceil((resetTime - Date.now()) / 1000);

      log.warn('Rate limit exceeded', {
        clientKey,
        tier,
        count,
        limit: limits.maxRequests,
      });

      return {
        status: 429,
        headers: {
          'content-type': 'application/json',
          'retry-after': String(Math.max(1, retryAfterSeconds)),
          'x-ratelimit-limit': String(limits.maxRequests),
          'x-ratelimit-remaining': '0',
          'x-ratelimit-reset': String(Math.ceil(resetTime / 1000)),
        },
        body: {
          code: 'RATE_LIMIT_EXCEEDED',
          message: `Rate limit exceeded. Maximum ${limits.maxRequests} requests per ${Math.round(limits.windowMs / 60_000)} minutes for '${tier}' tier.`,
          retryAfterSeconds: Math.max(1, retryAfterSeconds),
          tier,
          limit: limits.maxRequests,
          requestId: req.requestId,
        },
      };
    }

    // Execute downstream
    const response = await next();

    // Add rate limit headers
    if (includeHeaders) {
      const remaining = Math.max(0, limits.maxRequests - count);
      const resetTime = oldestTimestamp + limits.windowMs;
      response.headers['x-ratelimit-limit'] = String(limits.maxRequests);
      response.headers['x-ratelimit-remaining'] = String(remaining);
      response.headers['x-ratelimit-reset'] = String(Math.ceil(resetTime / 1000));
    }

    return response;
  };
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

export { SlidingWindowStore };
