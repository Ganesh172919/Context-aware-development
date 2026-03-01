import { createLogger } from '../core/logging/logger.js';

const log = createLogger('usage-meter');

export interface ApiRequestUsage {
  userId: string;
  period: string; // YYYY-MM
  totalRequests: number;
  byEndpoint: Record<string, number>;
  lastSeenAt?: string;
}

export interface AgentRunUsage {
  userId: string;
  period: string; // YYYY-MM
  totalRuns: number;
  totalComputeMs: number;
  lastSeenAt?: string;
}

function currentPeriod(d: Date = new Date()): string {
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${yyyy}-${mm}`;
}

function bucketKey(userId: string, period: string): string {
  return `${userId}:${period}`;
}

export class UsageMeter {
  private apiRequestBuckets = new Map<string, ApiRequestUsage>();
  private agentRunBuckets = new Map<string, AgentRunUsage>();
  private retentionMonths = 6;

  setRetentionMonths(months: number): void {
    this.retentionMonths = Math.max(1, Math.floor(months));
  }

  recordApiRequest(userId: string, endpoint: string, occurredAt: Date = new Date()): ApiRequestUsage {
    const period = currentPeriod(occurredAt);
    const key = bucketKey(userId, period);
    let bucket = this.apiRequestBuckets.get(key);
    if (!bucket) {
      bucket = { userId, period, totalRequests: 0, byEndpoint: {} };
      this.apiRequestBuckets.set(key, bucket);
    }

    bucket.totalRequests += 1;
    bucket.byEndpoint[endpoint] = (bucket.byEndpoint[endpoint] ?? 0) + 1;
    bucket.lastSeenAt = occurredAt.toISOString();
    return bucket;
  }

  recordAgentRun(userId: string, computeMs: number, occurredAt: Date = new Date()): AgentRunUsage {
    const safeComputeMs = Number.isFinite(computeMs) ? Math.max(0, Math.floor(computeMs)) : 0;
    const period = currentPeriod(occurredAt);
    const key = bucketKey(userId, period);
    let bucket = this.agentRunBuckets.get(key);
    if (!bucket) {
      bucket = { userId, period, totalRuns: 0, totalComputeMs: 0 };
      this.agentRunBuckets.set(key, bucket);
    }

    bucket.totalRuns += 1;
    bucket.totalComputeMs += safeComputeMs;
    bucket.lastSeenAt = occurredAt.toISOString();
    return bucket;
  }

  getApiRequestUsage(userId: string, period?: string): ApiRequestUsage {
    const p = period ?? currentPeriod();
    const key = bucketKey(userId, p);
    const bucket = this.apiRequestBuckets.get(key);
    if (bucket) return bucket;
    return { userId, period: p, totalRequests: 0, byEndpoint: {} };
  }

  getAgentRunUsage(userId: string, period?: string): AgentRunUsage {
    const p = period ?? currentPeriod();
    const key = bucketKey(userId, p);
    const bucket = this.agentRunBuckets.get(key);
    if (bucket) return bucket;
    return { userId, period: p, totalRuns: 0, totalComputeMs: 0 };
  }

  cleanup(now: Date = new Date()): number {
    const cutoff = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - this.retentionMonths, 1));
    let removed = 0;

    for (const [key, bucket] of this.apiRequestBuckets.entries()) {
      // period is YYYY-MM
      const year = Number(bucket.period.slice(0, 4));
      const month = Number(bucket.period.slice(5, 7));
      if (!Number.isFinite(year) || !Number.isFinite(month)) continue;
      const periodStart = new Date(Date.UTC(year, month - 1, 1));
      if (periodStart < cutoff) {
        this.apiRequestBuckets.delete(key);
        removed += 1;
      }
    }

    for (const [key, bucket] of this.agentRunBuckets.entries()) {
      const year = Number(bucket.period.slice(0, 4));
      const month = Number(bucket.period.slice(5, 7));
      if (!Number.isFinite(year) || !Number.isFinite(month)) continue;
      const periodStart = new Date(Date.UTC(year, month - 1, 1));
      if (periodStart < cutoff) {
        this.agentRunBuckets.delete(key);
        removed += 1;
      }
    }

    if (removed > 0) log.info('usage.cleanup', { removed, retentionMonths: this.retentionMonths });
    return removed;
  }
}

let _meter: UsageMeter | null = null;

export function getUsageMeter(): UsageMeter {
  if (!_meter) _meter = new UsageMeter();
  return _meter;
}

export function resetUsageMeter(): void {
  _meter = null;
}
