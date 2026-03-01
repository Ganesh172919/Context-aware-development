/**
 * Advanced Rate Limiter — Multi-algorithm rate limiting with tenant awareness.
 *
 * Features:
 *   - Token bucket algorithm
 *   - Sliding window counter
 *   - Fixed window counter
 *   - Leaky bucket algorithm
 *   - Per-tenant rate limits
 *   - Per-endpoint rate limits
 *   - Per-user rate limits
 *   - Dynamic limit adjustment
 *   - Rate limit headers
 *   - Burst handling with overdraft
 *   - Rate limit exemptions (allowlist)
 *   - Distributed-ready with pluggable storage
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type RateLimitAlgorithm = 'token-bucket' | 'sliding-window' | 'fixed-window' | 'leaky-bucket';

export interface RateLimitRule {
  id: string;
  name: string;
  algorithm: RateLimitAlgorithm;
  limit: number;
  windowMs: number;
  burstLimit?: number;
  scope: 'global' | 'tenant' | 'user' | 'ip' | 'endpoint';
  scopeKey?: string; // Specific tenant/user/endpoint to target
  priority: number;
  enabled: boolean;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  limit: number;
  resetAt: number;
  retryAfterMs?: number;
  rule: string;
  headers: Record<string, string>;
}

export interface RateLimitState {
  key: string;
  tokens: number;
  lastRefill: number;
  windowStart: number;
  windowCount: number;
  bucketLevel: number; // For leaky bucket
}

export interface RateLimitMetrics {
  totalRequests: number;
  allowedRequests: number;
  deniedRequests: number;
  denyRate: number;
  byRule: Record<string, { allowed: number; denied: number }>;
  topDeniedKeys: Array<{ key: string; denials: number }>;
}

// ---------------------------------------------------------------------------
// Advanced Rate Limiter
// ---------------------------------------------------------------------------

export class AdvancedRateLimiter {
  private readonly rules: RateLimitRule[] = [];
  private readonly states = new Map<string, RateLimitState>();
  private readonly allowlist = new Set<string>();
  private readonly denylist = new Set<string>();

  // Metrics
  private totalRequests = 0;
  private allowedRequests = 0;
  private deniedRequests = 0;
  private readonly ruleMetrics = new Map<string, { allowed: number; denied: number }>();
  private readonly denialCounts = new Map<string, number>();

  // ── Rule Management ──

  addRule(rule: RateLimitRule): void {
    this.rules.push(rule);
    this.rules.sort((a, b) => b.priority - a.priority); // Higher priority first
    this.ruleMetrics.set(rule.id, { allowed: 0, denied: 0 });
  }

  removeRule(ruleId: string): void {
    const idx = this.rules.findIndex((r) => r.id === ruleId);
    if (idx >= 0) this.rules.splice(idx, 1);
    this.ruleMetrics.delete(ruleId);
  }

  updateRule(ruleId: string, updates: Partial<RateLimitRule>): void {
    const rule = this.rules.find((r) => r.id === ruleId);
    if (rule) Object.assign(rule, updates);
  }

  // ── Rate Check ──

  check(request: {
    tenantId?: string;
    userId?: string;
    ip: string;
    endpoint: string;
  }): RateLimitResult {
    this.totalRequests++;

    // Check allowlist
    if (this.allowlist.has(request.ip) ||
        (request.userId && this.allowlist.has(request.userId)) ||
        (request.tenantId && this.allowlist.has(request.tenantId))) {
      this.allowedRequests++;
      return this.createAllowResult('allowlisted');
    }

    // Check denylist
    if (this.denylist.has(request.ip)) {
      this.deniedRequests++;
      return this.createDenyResult('denylisted', 0, 0, Date.now() + 3600_000);
    }

    // Evaluate rules in priority order
    for (const rule of this.rules) {
      if (!rule.enabled) continue;

      const key = this.buildKey(rule, request);
      if (!key) continue;

      const result = this.evaluateRule(rule, key);
      if (!result.allowed) {
        this.deniedRequests++;
        const ruleMetrics = this.ruleMetrics.get(rule.id);
        if (ruleMetrics) ruleMetrics.denied++;
        this.denialCounts.set(key, (this.denialCounts.get(key) || 0) + 1);
        return result;
      }
    }

    this.allowedRequests++;
    return this.createAllowResult('all-rules-passed');
  }

  private evaluateRule(rule: RateLimitRule, key: string): RateLimitResult {
    switch (rule.algorithm) {
      case 'token-bucket':
        return this.tokenBucket(rule, key);
      case 'sliding-window':
        return this.slidingWindow(rule, key);
      case 'fixed-window':
        return this.fixedWindow(rule, key);
      case 'leaky-bucket':
        return this.leakyBucket(rule, key);
      default:
        return this.createAllowResult(rule.id);
    }
  }

  // ── Token Bucket Algorithm ──

  private tokenBucket(rule: RateLimitRule, key: string): RateLimitResult {
    const state = this.getOrCreateState(key, rule);
    const now = Date.now();
    const elapsed = now - state.lastRefill;
    const refillRate = rule.limit / rule.windowMs; // tokens per ms

    // Refill tokens
    state.tokens = Math.min(
      rule.burstLimit || rule.limit,
      state.tokens + elapsed * refillRate,
    );
    state.lastRefill = now;

    if (state.tokens >= 1) {
      state.tokens--;
      const ruleMetrics = this.ruleMetrics.get(rule.id);
      if (ruleMetrics) ruleMetrics.allowed++;

      return {
        allowed: true,
        remaining: Math.floor(state.tokens),
        limit: rule.limit,
        resetAt: now + Math.ceil((rule.limit - state.tokens) / refillRate),
        rule: rule.id,
        headers: this.buildHeaders(Math.floor(state.tokens), rule.limit, now + rule.windowMs),
      };
    }

    const retryAfterMs = Math.ceil(1 / refillRate);
    return this.createDenyResult(rule.id, Math.floor(state.tokens), rule.limit, now + retryAfterMs);
  }

  // ── Sliding Window Counter ──

  private slidingWindow(rule: RateLimitRule, key: string): RateLimitResult {
    const state = this.getOrCreateState(key, rule);
    const now = Date.now();
    const windowStart = now - rule.windowMs;

    // Reset window if expired
    if (state.windowStart < windowStart) {
      // Weighted: count portion of previous window
      const overlapMs = Math.max(0, state.windowStart + rule.windowMs - windowStart);
      const overlapRatio = overlapMs / rule.windowMs;
      state.windowCount = Math.floor(state.windowCount * overlapRatio);
      state.windowStart = windowStart;
    }

    if (state.windowCount < rule.limit) {
      state.windowCount++;
      const remaining = rule.limit - state.windowCount;
      const ruleMetrics = this.ruleMetrics.get(rule.id);
      if (ruleMetrics) ruleMetrics.allowed++;

      return {
        allowed: true,
        remaining,
        limit: rule.limit,
        resetAt: state.windowStart + rule.windowMs,
        rule: rule.id,
        headers: this.buildHeaders(remaining, rule.limit, state.windowStart + rule.windowMs),
      };
    }

    return this.createDenyResult(rule.id, 0, rule.limit, state.windowStart + rule.windowMs);
  }

  // ── Fixed Window Counter ──

  private fixedWindow(rule: RateLimitRule, key: string): RateLimitResult {
    const state = this.getOrCreateState(key, rule);
    const now = Date.now();
    const currentWindow = Math.floor(now / rule.windowMs) * rule.windowMs;

    // Reset if new window
    if (state.windowStart < currentWindow) {
      state.windowCount = 0;
      state.windowStart = currentWindow;
    }

    if (state.windowCount < rule.limit) {
      state.windowCount++;
      const remaining = rule.limit - state.windowCount;
      const ruleMetrics = this.ruleMetrics.get(rule.id);
      if (ruleMetrics) ruleMetrics.allowed++;

      return {
        allowed: true,
        remaining,
        limit: rule.limit,
        resetAt: currentWindow + rule.windowMs,
        rule: rule.id,
        headers: this.buildHeaders(remaining, rule.limit, currentWindow + rule.windowMs),
      };
    }

    return this.createDenyResult(rule.id, 0, rule.limit, currentWindow + rule.windowMs);
  }

  // ── Leaky Bucket Algorithm ──

  private leakyBucket(rule: RateLimitRule, key: string): RateLimitResult {
    const state = this.getOrCreateState(key, rule);
    const now = Date.now();
    const elapsed = now - state.lastRefill;
    const leakRate = rule.limit / rule.windowMs; // requests per ms

    // Leak tokens
    state.bucketLevel = Math.max(0, state.bucketLevel - elapsed * leakRate);
    state.lastRefill = now;

    const maxLevel = rule.burstLimit || rule.limit;
    if (state.bucketLevel < maxLevel) {
      state.bucketLevel++;
      const remaining = Math.floor(maxLevel - state.bucketLevel);
      const ruleMetrics = this.ruleMetrics.get(rule.id);
      if (ruleMetrics) ruleMetrics.allowed++;

      return {
        allowed: true,
        remaining,
        limit: rule.limit,
        resetAt: now + Math.ceil(state.bucketLevel / leakRate),
        rule: rule.id,
        headers: this.buildHeaders(remaining, rule.limit, now + rule.windowMs),
      };
    }

    const retryAfterMs = Math.ceil(1 / leakRate);
    return this.createDenyResult(rule.id, 0, rule.limit, now + retryAfterMs);
  }

  // ── Allowlist / Denylist ──

  addToAllowlist(key: string): void {
    this.allowlist.add(key);
    this.denylist.delete(key);
  }

  removeFromAllowlist(key: string): void {
    this.allowlist.delete(key);
  }

  addToDenylist(key: string): void {
    this.denylist.add(key);
    this.allowlist.delete(key);
  }

  removeFromDenylist(key: string): void {
    this.denylist.delete(key);
  }

  // ── Dynamic Limit Adjustment ──

  adjustLimit(ruleId: string, newLimit: number): void {
    const rule = this.rules.find((r) => r.id === ruleId);
    if (rule) rule.limit = newLimit;
  }

  adjustBurstLimit(ruleId: string, newBurstLimit: number): void {
    const rule = this.rules.find((r) => r.id === ruleId);
    if (rule) rule.burstLimit = newBurstLimit;
  }

  // ── Metrics ──

  getMetrics(): RateLimitMetrics {
    const byRule: Record<string, { allowed: number; denied: number }> = {};
    for (const [ruleId, metrics] of this.ruleMetrics) {
      byRule[ruleId] = { ...metrics };
    }

    const topDenied = Array.from(this.denialCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([key, denials]) => ({ key, denials }));

    return {
      totalRequests: this.totalRequests,
      allowedRequests: this.allowedRequests,
      deniedRequests: this.deniedRequests,
      denyRate: this.totalRequests > 0 ? this.deniedRequests / this.totalRequests : 0,
      byRule,
      topDeniedKeys: topDenied,
    };
  }

  getRules(): RateLimitRule[] {
    return [...this.rules];
  }

  // ── Internals ──

  private buildKey(rule: RateLimitRule, request: {
    tenantId?: string;
    userId?: string;
    ip: string;
    endpoint: string;
  }): string | null {
    switch (rule.scope) {
      case 'global': return `global:${rule.id}`;
      case 'tenant': return request.tenantId ? `tenant:${request.tenantId}:${rule.id}` : null;
      case 'user': return request.userId ? `user:${request.userId}:${rule.id}` : null;
      case 'ip': return `ip:${request.ip}:${rule.id}`;
      case 'endpoint':
        if (rule.scopeKey && request.endpoint !== rule.scopeKey) return null;
        return `endpoint:${request.endpoint}:${request.ip}:${rule.id}`;
      default: return null;
    }
  }

  private getOrCreateState(key: string, rule: RateLimitRule): RateLimitState {
    if (!this.states.has(key)) {
      this.states.set(key, {
        key,
        tokens: rule.burstLimit || rule.limit,
        lastRefill: Date.now(),
        windowStart: Date.now(),
        windowCount: 0,
        bucketLevel: 0,
      });
    }
    return this.states.get(key)!;
  }

  private createAllowResult(rule: string): RateLimitResult {
    return {
      allowed: true,
      remaining: Infinity,
      limit: Infinity,
      resetAt: 0,
      rule,
      headers: {},
    };
  }

  private createDenyResult(rule: string, remaining: number, limit: number, resetAt: number): RateLimitResult {
    const retryAfterMs = Math.max(0, resetAt - Date.now());
    return {
      allowed: false,
      remaining,
      limit,
      resetAt,
      retryAfterMs,
      rule,
      headers: this.buildHeaders(remaining, limit, resetAt, retryAfterMs),
    };
  }

  private buildHeaders(remaining: number, limit: number, resetAt: number, retryAfterMs?: number): Record<string, string> {
    const headers: Record<string, string> = {
      'X-RateLimit-Limit': String(limit),
      'X-RateLimit-Remaining': String(Math.max(0, remaining)),
      'X-RateLimit-Reset': String(Math.ceil(resetAt / 1000)),
    };
    if (retryAfterMs !== undefined) {
      headers['Retry-After'] = String(Math.ceil(retryAfterMs / 1000));
    }
    return headers;
  }

  // ── Cleanup ──

  cleanup(): void {
    const now = Date.now();
    for (const [key, state] of this.states) {
      // Remove states older than 1 hour without activity
      if (now - state.lastRefill > 3600_000) {
        this.states.delete(key);
      }
    }
  }

  reset(): void {
    this.states.clear();
    this.totalRequests = 0;
    this.allowedRequests = 0;
    this.deniedRequests = 0;
    this.ruleMetrics.clear();
    this.denialCounts.clear();
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _limiter: AdvancedRateLimiter | null = null;

export function getAdvancedRateLimiter(): AdvancedRateLimiter {
  if (!_limiter) _limiter = new AdvancedRateLimiter();
  return _limiter;
}

export function resetAdvancedRateLimiter(): void {
  _limiter?.reset();
  _limiter = null;
}
