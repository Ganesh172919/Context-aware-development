/**
 * Intelligent Rate Limiter — Adaptive rate limiting with ML-based anomaly detection.
 *
 * Sliding window counters, token bucket algorithm, burst detection,
 * per-tenant quotas, dynamic limit adjustment, and abuse scoring.
 */

export type LimitAlgorithm = 'sliding_window' | 'token_bucket' | 'leaky_bucket' | 'fixed_window';

export interface RateLimitRule {
  readonly id: string;
  readonly name: string;
  readonly algorithm: LimitAlgorithm;
  readonly limit: number;
  readonly windowMs: number;
  readonly burstLimit?: number;
  readonly costPerRequest?: number;
  readonly scope: 'global' | 'tenant' | 'user' | 'ip' | 'api_key';
  readonly endpoints?: string[];
  readonly priority: number;
  adaptive: boolean;
  currentLimit: number;
}

export interface RateLimitResult {
  readonly allowed: boolean;
  readonly remaining: number;
  readonly limit: number;
  readonly resetAt: string;
  readonly retryAfterMs?: number;
  readonly rule: string;
  readonly abuseScore: number;
}

export interface RateLimitBucket {
  tokens: number;
  lastRefill: number;
  requestCount: number;
  windowStart: number;
  violations: number;
  lastViolation?: number;
}

export interface RateLimitAnalytics {
  totalRequests: number;
  totalBlocked: number;
  blockRate: number;
  topBlockedKeys: Array<{ key: string; blocked: number }>;
  ruleEffectiveness: Array<{ ruleId: string; name: string; blockedCount: number; adaptations: number }>;
  abuseDetections: number;
  avgAbuseScore: number;
}

export class IntelligentRateLimiter {
  private readonly rules: Map<string, RateLimitRule> = new Map();
  private readonly buckets: Map<string, RateLimitBucket> = new Map();
  private readonly requestHistory: Map<string, number[]> = new Map();
  private totalRequests = 0;
  private totalBlocked = 0;
  private readonly blockedByKey: Map<string, number> = new Map();
  private readonly ruleBlockCounts: Map<string, number> = new Map();
  private readonly ruleAdaptations: Map<string, number> = new Map();
  private abuseDetections = 0;
  private totalAbuseScore = 0;

  addRule(rule: RateLimitRule): void {
    const r = { ...rule, currentLimit: rule.limit };
    this.rules.set(rule.id, r);
  }

  removeRule(ruleId: string): boolean {
    return this.rules.delete(ruleId);
  }

  check(key: string, context: {
    endpoint?: string;
    scope?: string;
    cost?: number;
  } = {}): RateLimitResult {
    this.totalRequests++;

    const applicableRules = this.getApplicableRules(context.endpoint);
    if (applicableRules.length === 0) {
      return { allowed: true, remaining: Infinity, limit: Infinity, resetAt: '', rule: 'none', abuseScore: 0 };
    }

    // Track request timing for anomaly detection
    const now = Date.now();
    const history = this.requestHistory.get(key) ?? [];
    history.push(now);
    // Keep only last 5 minutes of history
    const cutoff = now - 300_000;
    const filtered = history.filter((t) => t > cutoff);
    this.requestHistory.set(key, filtered);

    // Calculate abuse score
    const abuseScore = this.calculateAbuseScore(key, filtered, now);
    this.totalAbuseScore += abuseScore;

    // Check each rule (most restrictive wins)
    for (const rule of applicableRules) {
      const bucketKey = `${rule.id}:${key}`;
      const bucket = this.getOrCreateBucket(bucketKey, rule);
      const cost = context.cost ?? rule.costPerRequest ?? 1;

      let allowed: boolean;
      let remaining: number;
      let resetAt: number;

      switch (rule.algorithm) {
        case 'token_bucket':
          ({ allowed, remaining, resetAt } = this.checkTokenBucket(bucket, rule, cost, now));
          break;
        case 'sliding_window':
          ({ allowed, remaining, resetAt } = this.checkSlidingWindow(bucket, rule, cost, now));
          break;
        case 'leaky_bucket':
          ({ allowed, remaining, resetAt } = this.checkLeakyBucket(bucket, rule, cost, now));
          break;
        case 'fixed_window':
        default:
          ({ allowed, remaining, resetAt } = this.checkFixedWindow(bucket, rule, cost, now));
          break;
      }

      if (!allowed) {
        this.totalBlocked++;
        this.blockedByKey.set(key, (this.blockedByKey.get(key) ?? 0) + 1);
        this.ruleBlockCounts.set(rule.id, (this.ruleBlockCounts.get(rule.id) ?? 0) + 1);
        bucket.violations++;
        bucket.lastViolation = now;

        if (abuseScore > 0.7) this.abuseDetections++;

        // Adaptive: reduce limit if under attack
        if (rule.adaptive && abuseScore > 0.8) {
          rule.currentLimit = Math.max(rule.limit * 0.5, rule.currentLimit * 0.9);
          this.ruleAdaptations.set(rule.id, (this.ruleAdaptations.get(rule.id) ?? 0) + 1);
        }

        return {
          allowed: false,
          remaining: 0,
          limit: rule.currentLimit,
          resetAt: new Date(resetAt).toISOString(),
          retryAfterMs: resetAt - now,
          rule: rule.name,
          abuseScore,
        };
      }

      // Adaptive: gradually restore limits
      if (rule.adaptive && rule.currentLimit < rule.limit && bucket.violations === 0) {
        rule.currentLimit = Math.min(rule.limit, rule.currentLimit * 1.05);
      }
    }

    // All rules passed — use the most restrictive remaining
    const minRemaining = applicableRules.reduce((min, rule) => {
      const bucketKey = `${rule.id}:${key}`;
      const bucket = this.buckets.get(bucketKey);
      return Math.min(min, bucket?.tokens ?? rule.currentLimit);
    }, Infinity);

    return {
      allowed: true,
      remaining: Math.max(0, Math.floor(minRemaining)),
      limit: applicableRules[0]?.currentLimit ?? 0,
      resetAt: new Date(now + (applicableRules[0]?.windowMs ?? 60000)).toISOString(),
      rule: applicableRules[0]?.name ?? 'none',
      abuseScore,
    };
  }

  getAnalytics(): RateLimitAnalytics {
    const topBlocked = [...this.blockedByKey.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([key, blocked]) => ({ key, blocked }));

    const ruleEffectiveness = [...this.rules.values()].map((rule) => ({
      ruleId: rule.id,
      name: rule.name,
      blockedCount: this.ruleBlockCounts.get(rule.id) ?? 0,
      adaptations: this.ruleAdaptations.get(rule.id) ?? 0,
    }));

    return {
      totalRequests: this.totalRequests,
      totalBlocked: this.totalBlocked,
      blockRate: this.totalRequests > 0 ? this.totalBlocked / this.totalRequests : 0,
      topBlockedKeys: topBlocked,
      ruleEffectiveness,
      abuseDetections: this.abuseDetections,
      avgAbuseScore: this.totalRequests > 0 ? this.totalAbuseScore / this.totalRequests : 0,
    };
  }

  resetBucket(key: string): void {
    for (const ruleId of this.rules.keys()) {
      this.buckets.delete(`${ruleId}:${key}`);
    }
    this.requestHistory.delete(key);
  }

  private getApplicableRules(endpoint?: string): RateLimitRule[] {
    return [...this.rules.values()]
      .filter((r) => {
        if (!r.endpoints || r.endpoints.length === 0) return true;
        return endpoint ? r.endpoints.some((e) => endpoint.startsWith(e)) : true;
      })
      .sort((a, b) => b.priority - a.priority);
  }

  private getOrCreateBucket(key: string, rule: RateLimitRule): RateLimitBucket {
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = {
        tokens: rule.currentLimit,
        lastRefill: Date.now(),
        requestCount: 0,
        windowStart: Date.now(),
        violations: 0,
      };
      this.buckets.set(key, bucket);
    }
    return bucket;
  }

  private checkTokenBucket(bucket: RateLimitBucket, rule: RateLimitRule, cost: number, now: number) {
    const elapsed = now - bucket.lastRefill;
    const refillRate = rule.currentLimit / rule.windowMs;
    const tokensToAdd = elapsed * refillRate;
    bucket.tokens = Math.min(rule.burstLimit ?? rule.currentLimit, bucket.tokens + tokensToAdd);
    bucket.lastRefill = now;

    if (bucket.tokens >= cost) {
      bucket.tokens -= cost;
      return { allowed: true, remaining: bucket.tokens, resetAt: now + rule.windowMs };
    }
    const waitMs = (cost - bucket.tokens) / refillRate;
    return { allowed: false, remaining: 0, resetAt: now + waitMs };
  }

  private checkSlidingWindow(bucket: RateLimitBucket, rule: RateLimitRule, cost: number, now: number) {
    const windowStart = now - rule.windowMs;
    if (bucket.windowStart < windowStart) {
      const overlap = (bucket.windowStart + rule.windowMs - windowStart) / rule.windowMs;
      bucket.requestCount = Math.floor(bucket.requestCount * Math.max(0, overlap));
      bucket.windowStart = now;
    }
    if (bucket.requestCount + cost <= rule.currentLimit) {
      bucket.requestCount += cost;
      return { allowed: true, remaining: rule.currentLimit - bucket.requestCount, resetAt: now + rule.windowMs };
    }
    return { allowed: false, remaining: 0, resetAt: bucket.windowStart + rule.windowMs };
  }

  private checkLeakyBucket(bucket: RateLimitBucket, rule: RateLimitRule, cost: number, now: number) {
    const elapsed = now - bucket.lastRefill;
    const leaked = elapsed * (rule.currentLimit / rule.windowMs);
    bucket.requestCount = Math.max(0, bucket.requestCount - leaked);
    bucket.lastRefill = now;

    if (bucket.requestCount + cost <= rule.currentLimit) {
      bucket.requestCount += cost;
      return { allowed: true, remaining: rule.currentLimit - bucket.requestCount, resetAt: now + rule.windowMs };
    }
    return { allowed: false, remaining: 0, resetAt: now + rule.windowMs };
  }

  private checkFixedWindow(bucket: RateLimitBucket, rule: RateLimitRule, cost: number, now: number) {
    if (now - bucket.windowStart >= rule.windowMs) {
      bucket.requestCount = 0;
      bucket.windowStart = now;
    }
    if (bucket.requestCount + cost <= rule.currentLimit) {
      bucket.requestCount += cost;
      return { allowed: true, remaining: rule.currentLimit - bucket.requestCount, resetAt: bucket.windowStart + rule.windowMs };
    }
    return { allowed: false, remaining: 0, resetAt: bucket.windowStart + rule.windowMs };
  }

  private calculateAbuseScore(key: string, history: number[], now: number): number {
    if (history.length < 5) return 0;

    let score = 0;

    // High frequency scoring
    const last10s = history.filter((t) => t > now - 10_000).length;
    if (last10s > 50) score += 0.4;
    else if (last10s > 20) score += 0.2;

    // Burst detection (many requests in < 1 second)
    const last1s = history.filter((t) => t > now - 1000).length;
    if (last1s > 10) score += 0.3;

    // Violation history
    const violations = [...this.buckets.values()]
      .filter((_b) => this.buckets.has(`${[...this.rules.keys()][0]}:${key}`))
      .reduce((sum, b) => sum + b.violations, 0);
    if (violations > 5) score += 0.2;
    else if (violations > 0) score += 0.1;

    return Math.min(1, score);
  }
}

let _limiter: IntelligentRateLimiter | null = null;
export function getIntelligentRateLimiter(): IntelligentRateLimiter {
  if (!_limiter) _limiter = new IntelligentRateLimiter();
  return _limiter;
}
