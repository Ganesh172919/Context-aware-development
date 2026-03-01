/**
 * Advanced Rate Limiter V2 — Multi-strategy, tier-aware rate limiting.
 *
 * Provides sophisticated rate limiting with:
 *   - Token bucket algorithm
 *   - Sliding window algorithm
 *   - Fixed window algorithm
 *   - Per-user, per-tenant, per-endpoint limiting
 *   - Tier-based rate limits
 *   - Burst allowance
 *   - Rate limit headers
 *   - Overage tracking for billing
 *   - Concurrency limiting
 */

import { createLogger } from '../core/logging/logger.js';

const log = createLogger('rate-limiter-v2');

export type LimitAlgorithm = 'token_bucket' | 'sliding_window' | 'fixed_window';

export interface RateLimitRule {
  key: string;
  maxRequests: number;
  windowMs: number;
  algorithm: LimitAlgorithm;
  burstSize?: number;
}

export interface RateLimitCheck {
  allowed: boolean;
  remaining: number;
  limit: number;
  resetAt: string;
  retryAfterMs?: number;
  headers: Record<string, string>;
}

interface BucketState {
  key: string;
  tokens: number;
  maxTokens: number;
  lastRefill: number;
  windowStart: number;
  requestCount: number;
  windowMs: number;
}

const TIER_LIMITS: Record<string, { rpm: number; rph: number; burst: number; concurrent: number }> = {
  free: { rpm: 20, rph: 200, burst: 5, concurrent: 2 },
  pro: { rpm: 100, rph: 2000, burst: 20, concurrent: 10 },
  team: { rpm: 300, rph: 10000, burst: 50, concurrent: 25 },
  enterprise: { rpm: 1000, rph: 50000, burst: 200, concurrent: 100 },
};

export class AdvancedRateLimiterV2 {
  private readonly buckets = new Map<string, BucketState>();
  private readonly concurrency = new Map<string, number>();
  private readonly overages: Array<{ key: string; timestamp: string }> = [];
  private cleanupTimer: ReturnType<typeof setInterval> | null = null;

  constructor() {
    this.cleanupTimer = setInterval(() => this.cleanup(), 60_000);
  }

  check(rule: RateLimitRule): RateLimitCheck {
    switch (rule.algorithm) {
      case 'token_bucket': return this.tokenBucket(rule);
      case 'sliding_window': return this.slidingWindow(rule);
      case 'fixed_window': return this.fixedWindow(rule);
      default: return this.tokenBucket(rule);
    }
  }

  checkUser(userId: string, tier: string, endpoint = 'default'): RateLimitCheck {
    const limits = TIER_LIMITS[tier] ?? TIER_LIMITS['free']!;
    return this.check({ key: `user:${userId}:${endpoint}`, maxRequests: limits.rpm, windowMs: 60_000, algorithm: 'token_bucket', burstSize: limits.burst });
  }

  checkTenant(tenantId: string, tier: string): RateLimitCheck {
    const limits = TIER_LIMITS[tier] ?? TIER_LIMITS['free']!;
    return this.check({ key: `tenant:${tenantId}`, maxRequests: limits.rph, windowMs: 3600_000, algorithm: 'sliding_window', burstSize: limits.burst * 5 });
  }

  private tokenBucket(rule: RateLimitRule): RateLimitCheck {
    const now = Date.now();
    let b = this.buckets.get(rule.key);
    if (!b) { b = { key: rule.key, tokens: rule.maxRequests, maxTokens: rule.maxRequests, lastRefill: now, windowStart: now, requestCount: 0, windowMs: rule.windowMs }; this.buckets.set(rule.key, b); }

    const elapsed = now - b.lastRefill;
    const refillRate = rule.maxRequests / rule.windowMs;
    b.tokens = Math.min(rule.maxRequests + (rule.burstSize ?? 0), b.tokens + elapsed * refillRate);
    b.lastRefill = now;

    if (b.tokens >= 1) {
      b.tokens -= 1;
      b.requestCount++;
      const resetAt = new Date(now + Math.ceil((rule.maxRequests - b.tokens) / refillRate)).toISOString();
      return { allowed: true, remaining: Math.floor(b.tokens), limit: rule.maxRequests, resetAt, headers: this.headers(Math.floor(b.tokens), rule.maxRequests, resetAt) };
    }

    const retryMs = Math.ceil(1 / refillRate);
    const resetAt = new Date(now + retryMs).toISOString();
    this.overages.push({ key: rule.key, timestamp: new Date().toISOString() });
    return { allowed: false, remaining: 0, limit: rule.maxRequests, resetAt, retryAfterMs: retryMs, headers: this.headers(0, rule.maxRequests, resetAt, retryMs) };
  }

  private slidingWindow(rule: RateLimitRule): RateLimitCheck {
    const now = Date.now();
    let b = this.buckets.get(rule.key);
    if (!b) { b = { key: rule.key, tokens: 0, maxTokens: rule.maxRequests, lastRefill: now, windowStart: now, requestCount: 0, windowMs: rule.windowMs }; this.buckets.set(rule.key, b); }

    const windowAge = now - b.windowStart;
    if (windowAge >= rule.windowMs) { b.windowStart = now; b.requestCount = 0; }
    else { b.requestCount = Math.floor(b.requestCount * (1 - windowAge / rule.windowMs)); }

    const remaining = rule.maxRequests - b.requestCount;
    const resetAt = new Date(b.windowStart + rule.windowMs).toISOString();

    if (remaining > 0) { b.requestCount++; return { allowed: true, remaining: remaining - 1, limit: rule.maxRequests, resetAt, headers: this.headers(remaining - 1, rule.maxRequests, resetAt) }; }

    const retryMs = rule.windowMs - windowAge;
    this.overages.push({ key: rule.key, timestamp: new Date().toISOString() });
    return { allowed: false, remaining: 0, limit: rule.maxRequests, resetAt, retryAfterMs: retryMs, headers: this.headers(0, rule.maxRequests, resetAt, retryMs) };
  }

  private fixedWindow(rule: RateLimitRule): RateLimitCheck {
    const now = Date.now();
    const wk = `${rule.key}:${Math.floor(now / rule.windowMs)}`;
    let b = this.buckets.get(wk);
    if (!b) { b = { key: wk, tokens: 0, maxTokens: rule.maxRequests, lastRefill: now, windowStart: Math.floor(now / rule.windowMs) * rule.windowMs, requestCount: 0, windowMs: rule.windowMs }; this.buckets.set(wk, b); }

    const remaining = rule.maxRequests - b.requestCount;
    const resetAt = new Date(b.windowStart + rule.windowMs).toISOString();

    if (remaining > 0) { b.requestCount++; return { allowed: true, remaining: remaining - 1, limit: rule.maxRequests, resetAt, headers: this.headers(remaining - 1, rule.maxRequests, resetAt) }; }

    const retryMs = (b.windowStart + rule.windowMs) - now;
    this.overages.push({ key: rule.key, timestamp: new Date().toISOString() });
    return { allowed: false, remaining: 0, limit: rule.maxRequests, resetAt, retryAfterMs: retryMs, headers: this.headers(0, rule.maxRequests, resetAt, retryMs) };
  }

  acquireConcurrency(key: string, max: number): boolean {
    const cur = this.concurrency.get(key) ?? 0;
    if (cur >= max) return false;
    this.concurrency.set(key, cur + 1);
    return true;
  }

  releaseConcurrency(key: string): void {
    const cur = this.concurrency.get(key) ?? 0;
    this.concurrency.set(key, Math.max(0, cur - 1));
  }

  private headers(remaining: number, limit: number, resetAt: string, retryMs?: number): Record<string, string> {
    const h: Record<string, string> = { 'X-RateLimit-Limit': String(limit), 'X-RateLimit-Remaining': String(remaining), 'X-RateLimit-Reset': resetAt };
    if (retryMs !== undefined) h['Retry-After'] = String(Math.ceil(retryMs / 1000));
    return h;
  }

  private cleanup(): void {
    const now = Date.now();
    for (const [key, b] of this.buckets) { if (now - b.lastRefill > b.windowMs * 2) this.buckets.delete(key); }
    if (this.overages.length > 10000) this.overages.splice(0, 5000);
  }

  destroy(): void { if (this.cleanupTimer) { clearInterval(this.cleanupTimer); this.cleanupTimer = null; } this.buckets.clear(); this.concurrency.clear(); }

  getStats(): { buckets: number; concurrencyKeys: number; totalOverages: number } {
    return { buckets: this.buckets.size, concurrencyKeys: this.concurrency.size, totalOverages: this.overages.length };
  }
}

let _limiter: AdvancedRateLimiterV2 | null = null;
export function getRateLimiterV2(): AdvancedRateLimiterV2 { if (!_limiter) _limiter = new AdvancedRateLimiterV2(); return _limiter; }
export function resetRateLimiterV2(): void { if (_limiter) { _limiter.destroy(); _limiter = null; } }
