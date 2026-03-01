/**
 * Comprehensive Monitoring and Observability System
 *
 * Enterprise-grade monitoring for ContextOS agent operations.
 *
 * Features:
 * - Real-time metrics collection
 * - Performance monitoring
 * - Agent health tracking
 * - Resource usage monitoring
 * - Event tracking and correlation
 * - Alert generation
 * - Metrics aggregation and rollup
 * - Exportable metrics for external systems (Prometheus, Grafana, etc.)
 */

import { EventEmitter } from 'node:events';

export interface Metric {
  name: string;
  value: number;
  timestamp: number;
  labels?: Record<string, string>;
  unit?: string;
}

export interface HealthStatus {
  status: 'healthy' | 'degraded' | 'unhealthy';
  components: {
    [component: string]: {
      status: 'healthy' | 'degraded' | 'unhealthy';
      message?: string;
      lastCheck: number;
    };
  };
  timestamp: number;
}

export interface PerformanceMetrics {
  requestsPerSecond: number;
  averageLatency: number; // ms
  p50Latency: number;
  p95Latency: number;
  p99Latency: number;
  errorRate: number; // percentage
  cacheHitRate: number; // percentage
}

export interface ResourceMetrics {
  memoryUsage: {
    heapUsed: number;
    heapTotal: number;
    external: number;
    rss: number;
  };
  cpuUsage: {
    user: number;
    system: number;
  };
}

export interface AgentMetrics {
  totalTasks: number;
  completedTasks: number;
  failedTasks: number;
  averageTaskDuration: number;
  activeConversations: number;
  contextUnitsProcessed: number;
  tokensGenerated: number;
}

export interface Alert {
  id: string;
  severity: 'info' | 'warning' | 'error' | 'critical';
  component: string;
  message: string;
  timestamp: number;
  resolved: boolean;
  resolvedAt?: number;
}

export class MonitoringSystem extends EventEmitter {
  private metrics: Map<string, Metric[]> = new Map();
  private latencies: number[] = [];
  private errors: number = 0;
  private requests: number = 0;
  private healthChecks: Map<string, HealthStatus['components'][string]> = new Map();
  private alerts: Alert[] = [];
  private startTime: number = Date.now();

  // Metric retention
  private readonly maxMetricsPerName = 1000;
  private readonly metricsRetentionMs = 1000 * 60 * 60; // 1 hour

  // Alert thresholds
  private readonly thresholds = {
    errorRateWarning: 0.05, // 5%
    errorRateCritical: 0.15, // 15%
    latencyWarning: 1000, // 1s
    latencyCritical: 5000, // 5s
    memoryWarning: 0.8, // 80% of heap
    memoryCritical: 0.95 // 95% of heap
  };

  constructor() {
    super();
    this.setupPeriodicTasks();
  }

  /**
   * Record a metric
   */
  recordMetric(name: string, value: number, labels?: Record<string, string>, unit?: string): void {
    const metric: Metric = {
      name,
      value,
      timestamp: Date.now(),
      labels,
      unit
    };

    if (!this.metrics.has(name)) {
      this.metrics.set(name, []);
    }

    const metrics = this.metrics.get(name)!;
    metrics.push(metric);

    // Trim old metrics
    if (metrics.length > this.maxMetricsPerName) {
      metrics.shift();
    }

    this.emit('metric', metric);
  }

  /**
   * Record request latency
   */
  recordLatency(latencyMs: number): void {
    this.latencies.push(latencyMs);
    this.requests++;

    // Keep last 1000 latencies for percentile calculation
    if (this.latencies.length > 1000) {
      this.latencies.shift();
    }

    this.recordMetric('request_latency_ms', latencyMs, undefined, 'milliseconds');

    // Check latency alerts
    if (latencyMs > this.thresholds.latencyCritical) {
      this.raiseAlert('critical', 'performance', `Critical latency: ${latencyMs}ms`);
    } else if (latencyMs > this.thresholds.latencyWarning) {
      this.raiseAlert('warning', 'performance', `High latency: ${latencyMs}ms`);
    }
  }

  /**
   * Record error
   */
  recordError(error: Error | string, component?: string): void {
    this.errors++;
    this.recordMetric('errors_total', 1, { component: component || 'unknown' });

    const errorRate = this.errors / Math.max(1, this.requests);
    if (errorRate > this.thresholds.errorRateCritical) {
      this.raiseAlert('critical', component || 'system', `Critical error rate: ${(errorRate * 100).toFixed(2)}%`);
    } else if (errorRate > this.thresholds.errorRateWarning) {
      this.raiseAlert('warning', component || 'system', `High error rate: ${(errorRate * 100).toFixed(2)}%`);
    }

    this.emit('error', { error, component, timestamp: Date.now() });
  }

  /**
   * Record health check
   */
  recordHealthCheck(
    component: string,
    status: 'healthy' | 'degraded' | 'unhealthy',
    message?: string
  ): void {
    this.healthChecks.set(component, {
      status,
      message,
      lastCheck: Date.now()
    });

    if (status === 'unhealthy') {
      this.raiseAlert('error', component, message || 'Component unhealthy');
    } else if (status === 'degraded') {
      this.raiseAlert('warning', component, message || 'Component degraded');
    }

    this.emit('healthCheck', { component, status, message });
  }

  /**
   * Get current health status
   */
  getHealthStatus(): HealthStatus {
    const components: HealthStatus['components'] = {};
    for (const [name, check] of this.healthChecks.entries()) {
      components[name] = check;
    }

    // Determine overall status
    let status: HealthStatus['status'] = 'healthy';
    for (const check of this.healthChecks.values()) {
      if (check.status === 'unhealthy') {
        status = 'unhealthy';
        break;
      } else if (check.status === 'degraded') {
        status = 'degraded';
      }
    }

    return {
      status,
      components,
      timestamp: Date.now()
    };
  }

  /**
   * Get performance metrics
   */
  getPerformanceMetrics(): PerformanceMetrics {
    const uptime = (Date.now() - this.startTime) / 1000;
    const requestsPerSecond = this.requests / uptime;

    const sortedLatencies = [...this.latencies].sort((a, b) => a - b);
    const p50Idx = Math.floor(sortedLatencies.length * 0.5);
    const p95Idx = Math.floor(sortedLatencies.length * 0.95);
    const p99Idx = Math.floor(sortedLatencies.length * 0.99);

    const averageLatency =
      this.latencies.length > 0
        ? this.latencies.reduce((sum, l) => sum + l, 0) / this.latencies.length
        : 0;

    const errorRate = this.requests > 0 ? (this.errors / this.requests) * 100 : 0;

    // Calculate cache hit rate from metrics
    const cacheHits = this.getMetricSum('cache_hits') || 0;
    const cacheMisses = this.getMetricSum('cache_misses') || 0;
    const cacheHitRate =
      cacheHits + cacheMisses > 0 ? (cacheHits / (cacheHits + cacheMisses)) * 100 : 0;

    return {
      requestsPerSecond,
      averageLatency,
      p50Latency: sortedLatencies[p50Idx] || 0,
      p95Latency: sortedLatencies[p95Idx] || 0,
      p99Latency: sortedLatencies[p99Idx] || 0,
      errorRate,
      cacheHitRate
    };
  }

  /**
   * Get resource metrics
   */
  getResourceMetrics(): ResourceMetrics {
    const memUsage = process.memoryUsage();
    const cpuUsage = process.cpuUsage();

    // Check memory alerts
    const heapRatio = memUsage.heapUsed / memUsage.heapTotal;
    if (heapRatio > this.thresholds.memoryCritical) {
      this.raiseAlert('critical', 'memory', `Critical memory usage: ${(heapRatio * 100).toFixed(2)}%`);
    } else if (heapRatio > this.thresholds.memoryWarning) {
      this.raiseAlert('warning', 'memory', `High memory usage: ${(heapRatio * 100).toFixed(2)}%`);
    }

    return {
      memoryUsage: {
        heapUsed: memUsage.heapUsed,
        heapTotal: memUsage.heapTotal,
        external: memUsage.external,
        rss: memUsage.rss
      },
      cpuUsage: {
        user: cpuUsage.user,
        system: cpuUsage.system
      }
    };
  }

  /**
   * Get agent-specific metrics
   */
  getAgentMetrics(): AgentMetrics {
    return {
      totalTasks: this.getMetricSum('agent_tasks_total') || 0,
      completedTasks: this.getMetricSum('agent_tasks_completed') || 0,
      failedTasks: this.getMetricSum('agent_tasks_failed') || 0,
      averageTaskDuration: this.getMetricAverage('agent_task_duration_ms') || 0,
      activeConversations: this.getMetricLatest('agent_active_conversations') || 0,
      contextUnitsProcessed: this.getMetricSum('context_units_processed') || 0,
      tokensGenerated: this.getMetricSum('tokens_generated') || 0
    };
  }

  /**
   * Get all metrics
   */
  getAllMetrics(): Map<string, Metric[]> {
    return new Map(this.metrics);
  }

  /**
   * Get specific metric
   */
  getMetric(name: string, limit?: number): Metric[] {
    const metrics = this.metrics.get(name) || [];
    return limit ? metrics.slice(-limit) : metrics;
  }

  /**
   * Get metric summary (avg, min, max)
   */
  getMetricSummary(name: string): {
    average: number;
    min: number;
    max: number;
    count: number;
    latest: number;
  } {
    const metrics = this.metrics.get(name) || [];
    if (metrics.length === 0) {
      return { average: 0, min: 0, max: 0, count: 0, latest: 0 };
    }

    const values = metrics.map((m) => m.value);
    const sum = values.reduce((a, b) => a + b, 0);
    const average = sum / values.length;
    const min = Math.min(...values);
    const max = Math.max(...values);
    const latest = values[values.length - 1] || 0;

    return { average, min, max, count: metrics.length, latest };
  }

  /**
   * Raise an alert
   */
  private raiseAlert(
    severity: Alert['severity'],
    component: string,
    message: string
  ): void {
    // Check if similar alert already exists and is unresolved
    const existingAlert = this.alerts.find(
      (a) => !a.resolved && a.component === component && a.message === message
    );

    if (existingAlert) {
      return; // Don't duplicate alerts
    }

    const alert: Alert = {
      id: `alert-${Date.now()}-${Math.random().toString(36).substring(7)}`,
      severity,
      component,
      message,
      timestamp: Date.now(),
      resolved: false
    };

    this.alerts.push(alert);

    // Trim old alerts (keep last 1000)
    if (this.alerts.length > 1000) {
      this.alerts = this.alerts.slice(-1000);
    }

    this.emit('alert', alert);
  }

  /**
   * Resolve an alert
   */
  resolveAlert(alertId: string): void {
    const alert = this.alerts.find((a) => a.id === alertId);
    if (alert) {
      alert.resolved = true;
      alert.resolvedAt = Date.now();
      this.emit('alertResolved', alert);
    }
  }

  /**
   * Get active alerts
   */
  getActiveAlerts(): Alert[] {
    return this.alerts.filter((a) => !a.resolved);
  }

  /**
   * Get all alerts
   */
  getAllAlerts(limit?: number): Alert[] {
    const sorted = [...this.alerts].sort((a, b) => b.timestamp - a.timestamp);
    return limit ? sorted.slice(0, limit) : sorted;
  }

  /**
   * Export metrics in Prometheus format
   */
  exportPrometheus(): string {
    const lines: string[] = [];

    for (const [name, metrics] of this.metrics.entries()) {
      if (metrics.length === 0) continue;

      const latest = metrics[metrics.length - 1]!;
      const metricName = name.replace(/[^a-zA-Z0-9_]/g, '_');

      // Add HELP and TYPE comments
      lines.push(`# HELP ${metricName} ${name}`);
      lines.push(`# TYPE ${metricName} gauge`);

      // Add metric with labels
      const labels = latest.labels
        ? Object.entries(latest.labels)
            .map(([k, v]) => `${k}="${v}"`)
            .join(',')
        : '';

      const labelsStr = labels ? `{${labels}}` : '';
      lines.push(`${metricName}${labelsStr} ${latest.value} ${latest.timestamp}`);
    }

    return lines.join('\n');
  }

  /**
   * Export metrics as JSON
   */
  exportJSON(): {
    health: HealthStatus;
    performance: PerformanceMetrics;
    resources: ResourceMetrics;
    agent: AgentMetrics;
    alerts: Alert[];
    uptime: number;
  } {
    return {
      health: this.getHealthStatus(),
      performance: this.getPerformanceMetrics(),
      resources: this.getResourceMetrics(),
      agent: this.getAgentMetrics(),
      alerts: this.getActiveAlerts(),
      uptime: (Date.now() - this.startTime) / 1000
    };
  }

  /**
   * Reset all metrics
   */
  reset(): void {
    this.metrics.clear();
    this.latencies = [];
    this.errors = 0;
    this.requests = 0;
    this.healthChecks.clear();
    this.alerts = [];
    this.startTime = Date.now();
    this.emit('reset');
  }

  /**
   * Helper: Get sum of metric values
   */
  private getMetricSum(name: string): number {
    const metrics = this.metrics.get(name) || [];
    return metrics.reduce((sum, m) => sum + m.value, 0);
  }

  /**
   * Helper: Get average of metric values
   */
  private getMetricAverage(name: string): number {
    const metrics = this.metrics.get(name) || [];
    if (metrics.length === 0) return 0;
    return this.getMetricSum(name) / metrics.length;
  }

  /**
   * Helper: Get latest metric value
   */
  private getMetricLatest(name: string): number {
    const metrics = this.metrics.get(name) || [];
    return metrics.length > 0 ? metrics[metrics.length - 1]!.value : 0;
  }

  /**
   * Setup periodic tasks
   */
  private setupPeriodicTasks(): void {
    // Cleanup old metrics every minute
    setInterval(() => {
      const cutoff = Date.now() - this.metricsRetentionMs;

      for (const [name, metrics] of this.metrics.entries()) {
        const filtered = metrics.filter((m) => m.timestamp > cutoff);
        if (filtered.length > 0) {
          this.metrics.set(name, filtered);
        } else {
          this.metrics.delete(name);
        }
      }
    }, 60000);

    // Record resource metrics every 10 seconds
    setInterval(() => {
      const resources = this.getResourceMetrics();
      this.recordMetric('memory_heap_used', resources.memoryUsage.heapUsed, undefined, 'bytes');
      this.recordMetric('memory_heap_total', resources.memoryUsage.heapTotal, undefined, 'bytes');
      this.recordMetric('cpu_user', resources.cpuUsage.user, undefined, 'microseconds');
      this.recordMetric('cpu_system', resources.cpuUsage.system, undefined, 'microseconds');
    }, 10000);
  }
}

/**
 * Global monitoring instance
 */
export const monitoring = new MonitoringSystem();

/**
 * Monitoring middleware for automatic request tracking
 */
export function createMonitoringMiddleware() {
  return {
    before: () => {
      return Date.now();
    },
    after: (startTime: number) => {
      const latency = Date.now() - startTime;
      monitoring.recordLatency(latency);
    },
    error: (error: Error, component?: string) => {
      monitoring.recordError(error, component);
    }
  };
}
