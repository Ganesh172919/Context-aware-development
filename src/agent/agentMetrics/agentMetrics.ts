/**
 * Agent Metrics — Performance tracking and optimization for AI agent operations.
 *
 * Tracks task completion rates, latency distributions, token consumption,
 * code quality scores, cost per operation, and provides analytics for
 * continuous agent improvement.
 */

// ── Types ──────────────────────────────────────────────────────────────────

export type TaskStatus = 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';
export type TaskType = 'generation' | 'refactoring' | 'testing' | 'review' | 'analysis' | 'documentation';

export interface TaskMetric {
  readonly taskId: string;
  readonly taskType: TaskType;
  readonly status: TaskStatus;
  readonly startedAt: number;
  readonly completedAt?: number;
  readonly durationMs?: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly totalCostUsd: number;
  readonly modelId: string;
  readonly qualityScore: number; // 0-1
  readonly linesGenerated: number;
  readonly iterationCount: number;
  readonly errorMessage?: string;
  readonly tenantId?: string;
  readonly metadata?: Record<string, unknown>;
}

export interface PerformanceSummary {
  readonly totalTasks: number;
  readonly completedTasks: number;
  readonly failedTasks: number;
  readonly completionRate: number;
  readonly avgDurationMs: number;
  readonly p50DurationMs: number;
  readonly p95DurationMs: number;
  readonly p99DurationMs: number;
  readonly totalTokensConsumed: number;
  readonly avgTokensPerTask: number;
  readonly totalCostUsd: number;
  readonly avgCostPerTask: number;
  readonly costPerLine: number;
  readonly avgQualityScore: number;
  readonly totalLinesGenerated: number;
  readonly avgIterations: number;
}

export interface TaskTypeBreakdown {
  readonly taskType: TaskType;
  readonly count: number;
  readonly completionRate: number;
  readonly avgDurationMs: number;
  readonly avgCostUsd: number;
  readonly avgQualityScore: number;
  readonly totalTokens: number;
}

export interface TimeWindow {
  readonly startTime: number;
  readonly endTime: number;
}

export interface TrendPoint {
  readonly timestamp: number;
  readonly value: number;
  readonly count: number;
}

export interface AgentMetricsConfig {
  readonly maxMetricsHistory: number;
  readonly trendWindowMs: number;
  readonly qualityThreshold: number;
}

// ── Default Config ─────────────────────────────────────────────────────────

const DEFAULT_CONFIG: AgentMetricsConfig = {
  maxMetricsHistory: 50000,
  trendWindowMs: 3600 * 1000, // 1 hour windows
  qualityThreshold: 0.7,
};

// ── Helper ─────────────────────────────────────────────────────────────────

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, index)] ?? 0;
}

// ── Agent Metrics ──────────────────────────────────────────────────────────

export class AgentMetrics {
  private readonly metrics: TaskMetric[] = [];
  private readonly config: AgentMetricsConfig;
  private readonly activeTimers: Map<string, number> = new Map();

  constructor(config: Partial<AgentMetricsConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  /** Start timing a task. Returns the task ID for later use. */
  startTask(taskId: string): void {
    this.activeTimers.set(taskId, Date.now());
  }

  /** Record a completed or failed task metric. */
  recordTask(metric: TaskMetric): void {
    const startTime = this.activeTimers.get(metric.taskId);
    const computedDurationMs =
      metric.durationMs ?? (startTime !== undefined ? Date.now() - startTime : undefined);

    const enriched: TaskMetric =
      computedDurationMs !== undefined ? { ...metric, durationMs: computedDurationMs } : metric;

    this.metrics.push(enriched);
    this.activeTimers.delete(metric.taskId);

    // Trim history
    if (this.metrics.length > this.config.maxMetricsHistory) {
      this.metrics.splice(0, this.metrics.length - this.config.maxMetricsHistory);
    }
  }

  /** Get performance summary for a time window. */
  getSummary(window?: TimeWindow): PerformanceSummary {
    const filtered = window
      ? this.metrics.filter((m) => m.startedAt >= window.startTime && m.startedAt <= window.endTime)
      : this.metrics;

    if (filtered.length === 0) {
      return {
        totalTasks: 0, completedTasks: 0, failedTasks: 0, completionRate: 0,
        avgDurationMs: 0, p50DurationMs: 0, p95DurationMs: 0, p99DurationMs: 0,
        totalTokensConsumed: 0, avgTokensPerTask: 0, totalCostUsd: 0,
        avgCostPerTask: 0, costPerLine: 0, avgQualityScore: 0,
        totalLinesGenerated: 0, avgIterations: 0,
      };
    }

    const completed = filtered.filter((m) => m.status === 'completed');
    const failed = filtered.filter((m) => m.status === 'failed');
    const durations = completed.map((m) => m.durationMs ?? 0).sort((a, b) => a - b);
    const totalTokens = filtered.reduce((s, m) => s + m.inputTokens + m.outputTokens, 0);
    const totalCost = filtered.reduce((s, m) => s + m.totalCostUsd, 0);
    const totalLines = filtered.reduce((s, m) => s + m.linesGenerated, 0);
    const totalQuality = completed.reduce((s, m) => s + m.qualityScore, 0);
    const totalIterations = filtered.reduce((s, m) => s + m.iterationCount, 0);

    return {
      totalTasks: filtered.length,
      completedTasks: completed.length,
      failedTasks: failed.length,
      completionRate: completed.length / filtered.length,
      avgDurationMs: durations.length > 0 ? durations.reduce((a, b) => a + b, 0) / durations.length : 0,
      p50DurationMs: percentile(durations, 50),
      p95DurationMs: percentile(durations, 95),
      p99DurationMs: percentile(durations, 99),
      totalTokensConsumed: totalTokens,
      avgTokensPerTask: totalTokens / filtered.length,
      totalCostUsd: totalCost,
      avgCostPerTask: totalCost / filtered.length,
      costPerLine: totalLines > 0 ? totalCost / totalLines : 0,
      avgQualityScore: completed.length > 0 ? totalQuality / completed.length : 0,
      totalLinesGenerated: totalLines,
      avgIterations: totalIterations / filtered.length,
    };
  }

  /** Get breakdown by task type. */
  getTaskTypeBreakdown(window?: TimeWindow): TaskTypeBreakdown[] {
    const filtered = window
      ? this.metrics.filter((m) => m.startedAt >= window.startTime && m.startedAt <= window.endTime)
      : this.metrics;

    const groups = new Map<TaskType, TaskMetric[]>();
    for (const m of filtered) {
      const group = groups.get(m.taskType) ?? [];
      group.push(m);
      groups.set(m.taskType, group);
    }

    return Array.from(groups.entries()).map(([taskType, tasks]) => {
      const completed = tasks.filter((t) => t.status === 'completed');
      return {
        taskType,
        count: tasks.length,
        completionRate: tasks.length > 0 ? completed.length / tasks.length : 0,
        avgDurationMs: completed.reduce((s, t) => s + (t.durationMs ?? 0), 0) / (completed.length || 1),
        avgCostUsd: tasks.reduce((s, t) => s + t.totalCostUsd, 0) / tasks.length,
        avgQualityScore: completed.reduce((s, t) => s + t.qualityScore, 0) / (completed.length || 1),
        totalTokens: tasks.reduce((s, t) => s + t.inputTokens + t.outputTokens, 0),
      };
    });
  }

  /** Get quality trend over time windows. */
  getQualityTrend(windowCount = 24): TrendPoint[] {
    if (this.metrics.length === 0) return [];

    const now = Date.now();
    const windowMs = this.config.trendWindowMs;
    const points: TrendPoint[] = [];

    for (let i = windowCount - 1; i >= 0; i--) {
      const windowStart = now - (i + 1) * windowMs;
      const windowEnd = now - i * windowMs;
      const windowMetrics = this.metrics.filter(
        (m) => m.startedAt >= windowStart && m.startedAt < windowEnd && m.status === 'completed',
      );

      if (windowMetrics.length > 0) {
        const avgQuality = windowMetrics.reduce((s, m) => s + m.qualityScore, 0) / windowMetrics.length;
        points.push({ timestamp: windowEnd, value: avgQuality, count: windowMetrics.length });
      }
    }

    return points;
  }

  /** Get cost trend over time windows. */
  getCostTrend(windowCount = 24): TrendPoint[] {
    if (this.metrics.length === 0) return [];

    const now = Date.now();
    const windowMs = this.config.trendWindowMs;
    const points: TrendPoint[] = [];

    for (let i = windowCount - 1; i >= 0; i--) {
      const windowStart = now - (i + 1) * windowMs;
      const windowEnd = now - i * windowMs;
      const windowMetrics = this.metrics.filter(
        (m) => m.startedAt >= windowStart && m.startedAt < windowEnd,
      );

      if (windowMetrics.length > 0) {
        const totalCost = windowMetrics.reduce((s, m) => s + m.totalCostUsd, 0);
        points.push({ timestamp: windowEnd, value: totalCost, count: windowMetrics.length });
      }
    }

    return points;
  }

  /** Get top error reasons. */
  getTopErrors(limit = 10): Array<{ message: string; count: number }> {
    const errorCounts = new Map<string, number>();
    for (const m of this.metrics) {
      if (m.status === 'failed' && m.errorMessage) {
        const count = errorCounts.get(m.errorMessage) ?? 0;
        errorCounts.set(m.errorMessage, count + 1);
      }
    }

    return Array.from(errorCounts.entries())
      .map(([message, count]) => ({ message, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, limit);
  }

  /** Get tasks that fell below the quality threshold. */
  getLowQualityTasks(limit = 20): TaskMetric[] {
    return this.metrics
      .filter((m) => m.status === 'completed' && m.qualityScore < this.config.qualityThreshold)
      .sort((a, b) => a.qualityScore - b.qualityScore)
      .slice(0, limit);
  }

  /** Get per-tenant cost summary. */
  getTenantCostSummary(): Map<string, { totalCost: number; taskCount: number; avgCost: number }> {
    const tenants = new Map<string, { totalCost: number; taskCount: number }>();

    for (const m of this.metrics) {
      const tenantId = m.tenantId ?? 'default';
      const current = tenants.get(tenantId) ?? { totalCost: 0, taskCount: 0 };
      current.totalCost += m.totalCostUsd;
      current.taskCount++;
      tenants.set(tenantId, current);
    }

    const result = new Map<string, { totalCost: number; taskCount: number; avgCost: number }>();
    for (const [id, data] of tenants) {
      result.set(id, { ...data, avgCost: data.totalCost / data.taskCount });
    }
    return result;
  }

  /** Get the total number of recorded metrics. */
  getMetricCount(): number {
    return this.metrics.length;
  }

  /** Get the number of currently active (timed) tasks. */
  getActiveTaskCount(): number {
    return this.activeTimers.size;
  }

  /** Export all metrics for external analysis. */
  exportMetrics(): ReadonlyArray<TaskMetric> {
    return [...this.metrics];
  }
}

// ── Singleton ──────────────────────────────────────────────────────────────

let instance: AgentMetrics | null = null;

export function getAgentMetrics(config?: Partial<AgentMetricsConfig>): AgentMetrics {
  if (!instance) {
    instance = new AgentMetrics(config);
  }
  return instance;
}
