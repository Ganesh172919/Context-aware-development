/**
 * Rate Governor — Intelligent, multi-algorithm rate limiting engine.
 *
 * Algorithms supported:
 *   - Token bucket
 *   - Sliding window counter
 *   - Fixed window counter
 *   - Leaky bucket
 *
 * Features:
 *   - Per-tenant rate limiting
 *   - Per-endpoint rate limiting
 *   - Dynamic rate adjustment based on load
 *   - Penalty system for abuse
 *   - Rate limit headers generation
 *   - Burst allowance
 *   - Whitelist/blacklist
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type RateLimitAlgorithm = 'token_bucket' | 'sliding_window' | 'fixed_window' | 'leaky_bucket';

export interface RateLimitRule {
  id: string;
  name: string;
  algorithm: RateLimitAlgorithm;
  maxRequests: number;
  windowMs: number;
  burstAllowance: number;
  penaltyMultiplier: number;
  applyTo: 'tenant' | 'user' | 'ip' | 'endpoint' | 'global';
  endpoints?: string[];
  tier?: string;
}

export interface RateLimitState {
  ruleId: string;
  key: string;
  tokens: number;
  windowStart: number;
  requestCount: number;
  lastRequestAt: number;
  penaltyCount: number;
  blockedUntil: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  limit: number;
  resetAtMs: number;
  retryAfterMs: number;
  rule: string;
  headers: Record<string, string>;
}

export interface RateGovernorMetrics {
  totalChecks: number;
  totalAllowed: number;
  totalBlocked: number;
  blockRate: number;
  activeRules: number;
  activeKeys: number;
  topBlockedKeys: Array<{ key: string; blockCount: number }>;
}

// ---------------------------------------------------------------------------
// Rate Governor
// ---------------------------------------------------------------------------

export class RateGovernor {
  private rules = new Map<string, RateLimitRule>();
  private states = new Map<string, RateLimitState>();
  private whitelist = new Set<string>();
  private blacklist = new Set<string>();
  private blockCounts = new Map<string, number>();

  // Metrics
  private totalChecks = 0;
  private totalAllowed = 0;
  private totalBlocked = 0;

  // -------------------------------------------------------------------------
  // Rule management
  // -------------------------------------------------------------------------

  addRule(rule: RateLimitRule): this {
    this.rules.set(rule.id, rule);
    return this;
  }

  removeRule(ruleId: string): boolean {
    return this.rules.delete(ruleId);
  }

  getRule(ruleId: string): RateLimitRule | undefined {
    return this.rules.get(ruleId);
  }

  listRules(): RateLimitRule[] {
    return [...this.rules.values()];
  }

  // -------------------------------------------------------------------------
  // Check rate limit
  // -------------------------------------------------------------------------

  check(key: string, ruleId: string): RateLimitResult {
    this.totalChecks++;

    // Whitelist bypass
    if (this.whitelist.has(key)) {
      this.totalAllowed++;
      return this.buildResult(true, Infinity, Infinity, 0, 0, ruleId);
    }

    // Blacklist immediate block
    if (this.blacklist.has(key)) {
      this.totalBlocked++;
      this.incrementBlockCount(key);
      return this.buildResult(false, 0, 0, Date.now() + 3600_000, 3600_000, ruleId);
    }

    const rule = this.rules.get(ruleId);
    if (!rule) {
      this.totalAllowed++;
      return this.buildResult(true, Infinity, Infinity, 0, 0, ruleId);
    }

    const stateKey = `${ruleId}:${key}`;
    let state = this.states.get(stateKey);

    if (!state) {
      state = {
        ruleId,
        key,
        tokens: rule.maxRequests + rule.burstAllowance,
        windowStart: Date.now(),
        requestCount: 0,
        lastRequestAt: 0,
        penaltyCount: 0,
        blockedUntil: 0,
      };
      this.states.set(stateKey, state);
    }

    // Check if still blocked from penalty
    if (state.blockedUntil > Date.now()) {
      this.totalBlocked++;
      this.incrementBlockCount(key);
      const retryAfter = state.blockedUntil - Date.now();
      return this.buildResult(false, 0, rule.maxRequests, state.blockedUntil, retryAfter, ruleId);
    }

    let result: RateLimitResult;

    switch (rule.algorithm) {
      case 'token_bucket':
        result = this.checkTokenBucket(state, rule);
        break;
      case 'sliding_window':
        result = this.checkSlidingWindow(state, rule);
        break;
      case 'fixed_window':
        result = this.checkFixedWindow(state, rule);
        break;
      case 'leaky_bucket':
        result = this.checkLeakyBucket(state, rule);
        break;
      default:
        result = this.checkTokenBucket(state, rule);
    }

    if (result.allowed) {
      this.totalAllowed++;
    } else {
      this.totalBlocked++;
      this.incrementBlockCount(key);

      // Apply penalty escalation
      state.penaltyCount++;
      if (state.penaltyCount > 5) {
        const penaltyDuration =
          rule.windowMs * rule.penaltyMultiplier * Math.min(state.penaltyCount, 10);
        state.blockedUntil = Date.now() + penaltyDuration;
      }
    }

    return result;
  }

  consume(key: string, ruleId: string, amount = 1): RateLimitResult {
    const result = this.check(key, ruleId);
    if (!result.allowed) return result;

    const stateKey = `${ruleId}:${key}`;
    const state = this.states.get(stateKey);
    if (state) {
      state.tokens = Math.max(0, state.tokens - (amount - 1)); // 1 already consumed in check
      state.requestCount += amount - 1;
    }

    return {
      ...result,
      remaining: Math.max(0, result.remaining - (amount - 1)),
    };
  }

  // -------------------------------------------------------------------------
  // Algorithm implementations
  // -------------------------------------------------------------------------

  private checkTokenBucket(state: RateLimitState, rule: RateLimitRule): RateLimitResult {
    const now = Date.now();
    const elapsedMs = now - state.lastRequestAt;
    const refillRate = rule.maxRequests / rule.windowMs;
    const maxTokens = rule.maxRequests + rule.burstAllowance;

    // Refill tokens based on elapsed time
    state.tokens = Math.min(maxTokens, state.tokens + elapsedMs * refillRate);

    if (state.tokens >= 1) {
      state.tokens -= 1;
      state.lastRequestAt = now;
      state.requestCount++;
      const resetAt = now + rule.windowMs;
      return this.buildResult(
        true,
        Math.floor(state.tokens),
        rule.maxRequests,
        resetAt,
        0,
        rule.id,
      );
    }

    const retryAfter = Math.ceil((1 - state.tokens) / refillRate);
    return this.buildResult(false, 0, rule.maxRequests, now + retryAfter, retryAfter, rule.id);
  }

  private checkSlidingWindow(state: RateLimitState, rule: RateLimitRule): RateLimitResult {
    const now = Date.now();
    const windowStart = now - rule.windowMs;

    // Decay old requests
    if (state.windowStart < windowStart) {
      const elapsedFraction = (now - state.windowStart) / rule.windowMs;
      state.requestCount = Math.max(
        0,
        Math.floor(state.requestCount * (1 - elapsedFraction)),
      );
      state.windowStart = now;
    }

    const effectiveLimit = rule.maxRequests + rule.burstAllowance;

    if (state.requestCount < effectiveLimit) {
      state.requestCount++;
      state.lastRequestAt = now;
      const remaining = effectiveLimit - state.requestCount;
      return this.buildResult(
        true,
        remaining,
        rule.maxRequests,
        state.windowStart + rule.windowMs,
        0,
        rule.id,
      );
    }

    const resetAt = state.windowStart + rule.windowMs;
    return this.buildResult(false, 0, rule.maxRequests, resetAt, resetAt - now, rule.id);
  }

  private checkFixedWindow(state: RateLimitState, rule: RateLimitRule): RateLimitResult {
    const now = Date.now();

    // Reset window if expired
    if (now - state.windowStart > rule.windowMs) {
      state.windowStart = now;
      state.requestCount = 0;
    }

    const effectiveLimit = rule.maxRequests + rule.burstAllowance;

    if (state.requestCount < effectiveLimit) {
      state.requestCount++;
      state.lastRequestAt = now;
      return this.buildResult(
        true,
        effectiveLimit - state.requestCount,
        rule.maxRequests,
        state.windowStart + rule.windowMs,
        0,
        rule.id,
      );
    }

    const resetAt = state.windowStart + rule.windowMs;
    return this.buildResult(false, 0, rule.maxRequests, resetAt, resetAt - now, rule.id);
  }

  private checkLeakyBucket(state: RateLimitState, rule: RateLimitRule): RateLimitResult {
    const now = Date.now();
    const leakRate = rule.maxRequests / rule.windowMs; // requests per ms
    const elapsed = now - state.lastRequestAt;
    const leaked = elapsed * leakRate;

    state.tokens = Math.max(0, state.tokens - leaked);
    state.lastRequestAt = now;

    const maxQueue = rule.maxRequests + rule.burstAllowance;

    if (state.tokens < maxQueue) {
      state.tokens += 1;
      state.requestCount++;
      return this.buildResult(
        true,
        Math.floor(maxQueue - state.tokens),
        rule.maxRequests,
        now + rule.windowMs,
        0,
        rule.id,
      );
    }

    const retryAfter = Math.ceil(1 / leakRate);
    return this.buildResult(false, 0, rule.maxRequests, now + retryAfter, retryAfter, rule.id);
  }

  // -------------------------------------------------------------------------
  // Whitelist / Blacklist
  // -------------------------------------------------------------------------

  addToWhitelist(key: string): void {
    this.whitelist.add(key);
    this.blacklist.delete(key);
  }

  addToBlacklist(key: string): void {
    this.blacklist.add(key);
    this.whitelist.delete(key);
  }

  removeFromWhitelist(key: string): void {
    this.whitelist.delete(key);
  }

  removeFromBlacklist(key: string): void {
    this.blacklist.delete(key);
  }

  // -------------------------------------------------------------------------
  // Reset
  // -------------------------------------------------------------------------

  resetKey(key: string, ruleId?: string): void {
    if (ruleId) {
      this.states.delete(`${ruleId}:${key}`);
    } else {
      for (const stateKey of this.states.keys()) {
        if (stateKey.endsWith(`:${key}`)) {
          this.states.delete(stateKey);
        }
      }
    }
    this.blockCounts.delete(key);
  }

  resetAll(): void {
    this.states.clear();
    this.blockCounts.clear();
  }

  // -------------------------------------------------------------------------
  // Cleanup (remove expired entries)
  // -------------------------------------------------------------------------

  cleanup(): number {
    const now = Date.now();
    let cleaned = 0;
    for (const [stateKey, state] of this.states) {
      const rule = this.rules.get(state.ruleId);
      if (!rule) {
        this.states.delete(stateKey);
        cleaned++;
        continue;
      }
      if (now - state.lastRequestAt > rule.windowMs * 3) {
        this.states.delete(stateKey);
        cleaned++;
      }
    }
    return cleaned;
  }

  // -------------------------------------------------------------------------
  // Metrics
  // -------------------------------------------------------------------------

  getMetrics(): RateGovernorMetrics {
    const topBlocked = [...this.blockCounts.entries()]
      .map(([key, count]) => ({ key, blockCount: count }))
      .sort((a, b) => b.blockCount - a.blockCount)
      .slice(0, 20);

    return {
      totalChecks: this.totalChecks,
      totalAllowed: this.totalAllowed,
      totalBlocked: this.totalBlocked,
      blockRate:
        this.totalChecks > 0 ? this.totalBlocked / this.totalChecks : 0,
      activeRules: this.rules.size,
      activeKeys: this.states.size,
      topBlockedKeys: topBlocked,
    };
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  private buildResult(
    allowed: boolean,
    remaining: number,
    limit: number,
    resetAtMs: number,
    retryAfterMs: number,
    rule: string,
  ): RateLimitResult {
    return {
      allowed,
      remaining: Math.max(0, Math.floor(remaining)),
      limit,
      resetAtMs,
      retryAfterMs: Math.max(0, Math.ceil(retryAfterMs)),
      rule,
      headers: {
        'X-RateLimit-Limit': String(limit),
        'X-RateLimit-Remaining': String(Math.max(0, Math.floor(remaining))),
        'X-RateLimit-Reset': String(Math.ceil(resetAtMs / 1000)),
        ...(retryAfterMs > 0
          ? { 'Retry-After': String(Math.ceil(retryAfterMs / 1000)) }
          : {}),
      },
    };
  }

  private incrementBlockCount(key: string): void {
    this.blockCounts.set(key, (this.blockCounts.get(key) ?? 0) + 1);
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let governor: RateGovernor | null = null;

export function getRateGovernor(): RateGovernor {
  if (!governor) {
    governor = new RateGovernor();
  }
  return governor;
}
