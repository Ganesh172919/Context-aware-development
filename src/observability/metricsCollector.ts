/**
 * Metrics Collector
 *
 * Prometheus-compatible metrics collection:
 *  - Counters (monotonically increasing)
 *  - Gauges (arbitrary values)
 *  - Histograms (distribution of values)
 *
 * Export format matches Prometheus text exposition.
 */
import { createLogger } from '../core/logging/logger.js';

const log = createLogger('metrics-collector');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type MetricType = 'counter' | 'gauge' | 'histogram';

interface MetricLabels {
  [key: string]: string;
}

interface MetricEntry {
  name: string;
  help: string;
  type: MetricType;
}

interface CounterValue {
  value: number;
  labels: MetricLabels;
}

interface GaugeValue {
  value: number;
  labels: MetricLabels;
}

interface HistogramValue {
  sum: number;
  count: number;
  buckets: Map<number, number>;
  labels: MetricLabels;
}

// ---------------------------------------------------------------------------
// Metrics Collector
// ---------------------------------------------------------------------------

export class MetricsCollector {
  private metrics: Map<string, MetricEntry> = new Map();
  private counters: Map<string, CounterValue[]> = new Map();
  private gauges: Map<string, GaugeValue[]> = new Map();
  private histograms: Map<string, HistogramValue[]> = new Map();

  private readonly defaultBuckets = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000];

  // -----------------------------------------------------------------------
  // Registration
  // -----------------------------------------------------------------------

  /**
   * Register a counter metric.
   */
  registerCounter(name: string, help: string): void {
    this.metrics.set(name, { name, help, type: 'counter' });
    if (!this.counters.has(name)) this.counters.set(name, []);
  }

  /**
   * Register a gauge metric.
   */
  registerGauge(name: string, help: string): void {
    this.metrics.set(name, { name, help, type: 'gauge' });
    if (!this.gauges.has(name)) this.gauges.set(name, []);
  }

  /**
   * Register a histogram metric.
   */
  registerHistogram(name: string, help: string, buckets?: number[]): void {
    this.metrics.set(name, { name, help, type: 'histogram' });
    if (!this.histograms.has(name)) this.histograms.set(name, []);
  }

  // -----------------------------------------------------------------------
  // Counter operations
  // -----------------------------------------------------------------------

  /**
   * Increment a counter.
   */
  incCounter(name: string, labels: MetricLabels = {}, value = 1): void {
    const entries = this.counters.get(name);
    if (!entries) {
      this.registerCounter(name, name);
      return this.incCounter(name, labels, value);
    }

    const existing = entries.find((e) => labelsMatch(e.labels, labels));
    if (existing) {
      existing.value += value;
    } else {
      entries.push({ value, labels });
    }
  }

  // -----------------------------------------------------------------------
  // Gauge operations
  // -----------------------------------------------------------------------

  /**
   * Set a gauge value.
   */
  setGauge(name: string, value: number, labels: MetricLabels = {}): void {
    const entries = this.gauges.get(name);
    if (!entries) {
      this.registerGauge(name, name);
      return this.setGauge(name, value, labels);
    }

    const existing = entries.find((e) => labelsMatch(e.labels, labels));
    if (existing) {
      existing.value = value;
    } else {
      entries.push({ value, labels });
    }
  }

  /**
   * Increment a gauge.
   */
  incGauge(name: string, labels: MetricLabels = {}, delta = 1): void {
    const entries = this.gauges.get(name);
    if (!entries) {
      this.registerGauge(name, name);
      return this.incGauge(name, labels, delta);
    }

    const existing = entries.find((e) => labelsMatch(e.labels, labels));
    if (existing) {
      existing.value += delta;
    } else {
      entries.push({ value: delta, labels });
    }
  }

  /**
   * Decrement a gauge.
   */
  decGauge(name: string, labels: MetricLabels = {}, delta = 1): void {
    this.incGauge(name, labels, -delta);
  }

  // -----------------------------------------------------------------------
  // Histogram operations
  // -----------------------------------------------------------------------

  /**
   * Observe a value in a histogram.
   */
  observeHistogram(name: string, value: number, labels: MetricLabels = {}): void {
    const entries = this.histograms.get(name);
    if (!entries) {
      this.registerHistogram(name, name);
      return this.observeHistogram(name, value, labels);
    }

    let existing = entries.find((e) => labelsMatch(e.labels, labels));
    if (!existing) {
      const buckets = new Map<number, number>();
      for (const b of this.defaultBuckets) {
        buckets.set(b, 0);
      }
      existing = { sum: 0, count: 0, buckets, labels };
      entries.push(existing);
    }

    existing.sum += value;
    existing.count += 1;

    for (const [bucket] of existing.buckets) {
      if (value <= bucket) {
        existing.buckets.set(bucket, (existing.buckets.get(bucket) ?? 0) + 1);
      }
    }
  }

  /**
   * Time an async function and record in a histogram.
   */
  async timeHistogram<T>(
    name: string,
    fn: () => Promise<T>,
    labels: MetricLabels = {},
  ): Promise<T> {
    const start = performance.now();
    try {
      return await fn();
    } finally {
      const durationMs = performance.now() - start;
      this.observeHistogram(name, durationMs, labels);
    }
  }

  // -----------------------------------------------------------------------
  // Export
  // -----------------------------------------------------------------------

  /**
   * Export all metrics in Prometheus text exposition format.
   */
  toPrometheusText(): string {
    const lines: string[] = [];

    for (const [name, meta] of this.metrics) {
      lines.push(`# HELP ${name} ${meta.help}`);
      lines.push(`# TYPE ${name} ${meta.type}`);

      if (meta.type === 'counter') {
        const entries = this.counters.get(name) ?? [];
        for (const entry of entries) {
          lines.push(`${name}${formatLabels(entry.labels)} ${entry.value}`);
        }
      }

      if (meta.type === 'gauge') {
        const entries = this.gauges.get(name) ?? [];
        for (const entry of entries) {
          lines.push(`${name}${formatLabels(entry.labels)} ${entry.value}`);
        }
      }

      if (meta.type === 'histogram') {
        const entries = this.histograms.get(name) ?? [];
        for (const entry of entries) {
          const sortedBuckets = [...entry.buckets.entries()].sort((a, b) => a[0] - b[0]);
          for (const [bucket, count] of sortedBuckets) {
            lines.push(`${name}_bucket${formatLabels({ ...entry.labels, le: String(bucket) })} ${count}`);
          }
          lines.push(`${name}_bucket${formatLabels({ ...entry.labels, le: '+Inf' })} ${entry.count}`);
          lines.push(`${name}_sum${formatLabels(entry.labels)} ${entry.sum}`);
          lines.push(`${name}_count${formatLabels(entry.labels)} ${entry.count}`);
        }
      }

      lines.push('');
    }

    return lines.join('\n');
  }

  /**
   * Export as JSON (for internal dashboards).
   */
  toJSON(): Record<string, unknown> {
    const result: Record<string, unknown> = {};

    for (const [name, meta] of this.metrics) {
      if (meta.type === 'counter') {
        result[name] = (this.counters.get(name) ?? []).map((e) => ({
          labels: e.labels,
          value: e.value,
        }));
      }
      if (meta.type === 'gauge') {
        result[name] = (this.gauges.get(name) ?? []).map((e) => ({
          labels: e.labels,
          value: e.value,
        }));
      }
      if (meta.type === 'histogram') {
        result[name] = (this.histograms.get(name) ?? []).map((e) => ({
          labels: e.labels,
          sum: e.sum,
          count: e.count,
          buckets: Object.fromEntries(e.buckets),
        }));
      }
    }

    return result;
  }

  /**
   * Reset all metrics.
   */
  reset(): void {
    this.counters.clear();
    this.gauges.clear();
    this.histograms.clear();
    for (const [name, meta] of this.metrics) {
      if (meta.type === 'counter') this.counters.set(name, []);
      if (meta.type === 'gauge') this.gauges.set(name, []);
      if (meta.type === 'histogram') this.histograms.set(name, []);
    }
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function labelsMatch(a: MetricLabels, b: MetricLabels): boolean {
  const keysA = Object.keys(a).sort();
  const keysB = Object.keys(b).sort();
  if (keysA.length !== keysB.length) return false;
  return keysA.every((k, i) => k === keysB[i] && a[k] === b[k]);
}

function formatLabels(labels: MetricLabels): string {
  const entries = Object.entries(labels);
  if (entries.length === 0) return '';
  return `{${entries.map(([k, v]) => `${k}="${v}"`).join(',')}}`;
}

// ---------------------------------------------------------------------------
// Well-known metric names
// ---------------------------------------------------------------------------

export const METRICS = {
  // HTTP
  HTTP_REQUESTS_TOTAL: 'cad_http_requests_total',
  HTTP_REQUEST_DURATION_MS: 'cad_http_request_duration_ms',
  HTTP_ACTIVE_CONNECTIONS: 'cad_http_active_connections',

  // Agent
  AGENT_RUNS_TOTAL: 'cad_agent_runs_total',
  AGENT_RUN_DURATION_MS: 'cad_agent_run_duration_ms',
  AGENT_TOKENS_USED: 'cad_agent_tokens_used',

  // Context
  CONTEXT_RETRIEVAL_DURATION_MS: 'cad_context_retrieval_duration_ms',
  CONTEXT_UNITS_TOTAL: 'cad_context_units_total',

  // Queue
  QUEUE_JOBS_TOTAL: 'cad_queue_jobs_total',
  QUEUE_DEPTH: 'cad_queue_depth',
  QUEUE_JOB_DURATION_MS: 'cad_queue_job_duration_ms',

  // Errors
  ERRORS_TOTAL: 'cad_errors_total',

  // System
  PROCESS_MEMORY_BYTES: 'cad_process_memory_bytes',
  PROCESS_UPTIME_SECONDS: 'cad_process_uptime_seconds',
} as const;

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _collector: MetricsCollector | null = null;

export function getMetricsCollector(): MetricsCollector {
  if (!_collector) {
    _collector = new MetricsCollector();
    // Register default metrics
    _collector.registerCounter(METRICS.HTTP_REQUESTS_TOTAL, 'Total HTTP requests');
    _collector.registerHistogram(METRICS.HTTP_REQUEST_DURATION_MS, 'HTTP request duration in ms');
    _collector.registerGauge(METRICS.HTTP_ACTIVE_CONNECTIONS, 'Active HTTP connections');
    _collector.registerCounter(METRICS.AGENT_RUNS_TOTAL, 'Total agent runs');
    _collector.registerHistogram(METRICS.AGENT_RUN_DURATION_MS, 'Agent run duration in ms');
    _collector.registerCounter(METRICS.AGENT_TOKENS_USED, 'Total AI tokens used');
    _collector.registerHistogram(METRICS.CONTEXT_RETRIEVAL_DURATION_MS, 'Context retrieval duration');
    _collector.registerGauge(METRICS.CONTEXT_UNITS_TOTAL, 'Total context units');
    _collector.registerCounter(METRICS.QUEUE_JOBS_TOTAL, 'Total queue jobs processed');
    _collector.registerGauge(METRICS.QUEUE_DEPTH, 'Current queue depth');
    _collector.registerCounter(METRICS.ERRORS_TOTAL, 'Total errors');
  }
  return _collector;
}

export function resetMetricsCollector(): void {
  _collector = null;
}
