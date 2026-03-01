/**
 * Performance Benchmarking Engine — Automated performance regression detection.
 *
 * Features:
 *   - Multi-metric benchmarking (latency, throughput, memory)
 *   - Statistical analysis (mean, p50, p95, p99, stddev)
 *   - Regression detection with configurable thresholds
 *   - Baseline management
 *   - Trend visualization data
 *   - Load simulation
 *   - Resource profiling
 */

export interface BenchmarkConfig {
  name: string;
  iterations: number;
  warmupIterations: number;
  timeoutMs: number;
  fn: () => Promise<void> | void;
  setup?: () => Promise<void>;
  teardown?: () => Promise<void>;
}

export interface BenchmarkStats {
  mean: number;
  median: number;
  p50: number;
  p95: number;
  p99: number;
  min: number;
  max: number;
  stddev: number;
  samples: number;
}

export interface BenchmarkResult {
  name: string;
  latency: BenchmarkStats;
  throughput: number;
  memoryDeltaMB: number;
  timestamp: string;
  passed: boolean;
  regressions: RegressionAlert[];
}

export interface RegressionAlert {
  metric: string;
  baseline: number;
  current: number;
  changePercent: number;
  threshold: number;
  severity: 'warning' | 'critical';
}

export interface Baseline {
  name: string;
  stats: BenchmarkStats;
  throughput: number;
  memoryDeltaMB: number;
  recordedAt: string;
}

export class PerformanceBenchmarkEngine {
  private baselines = new Map<string, Baseline>();
  private history: BenchmarkResult[] = [];
  private regressionThreshold = 1.3; // 30% regression default

  setRegressionThreshold(multiplier: number): void { this.regressionThreshold = multiplier; }

  async runBenchmark(config: BenchmarkConfig): Promise<BenchmarkResult> {
    if (config.setup) await config.setup();

    // Warmup
    for (let i = 0; i < config.warmupIterations; i++) { await config.fn(); }

    // Measure
    const durations: number[] = [];
    const memBefore = typeof process !== 'undefined' ? process.memoryUsage().heapUsed : 0;

    for (let i = 0; i < config.iterations; i++) {
      const start = performance.now();
      await config.fn();
      durations.push(performance.now() - start);
    }

    const memAfter = typeof process !== 'undefined' ? process.memoryUsage().heapUsed : 0;
    if (config.teardown) await config.teardown();

    const stats = this.calculateStats(durations);
    const throughput = stats.mean > 0 ? Math.round(1000 / stats.mean) : 0;
    const memoryDelta = Math.round((memAfter - memBefore) / 1048576 * 100) / 100;

    // Check regressions against baseline
    const regressions: RegressionAlert[] = [];
    const baseline = this.baselines.get(config.name);
    if (baseline) {
      if (stats.p95 > baseline.stats.p95 * this.regressionThreshold) {
        regressions.push({ metric: 'p95_latency', baseline: baseline.stats.p95, current: stats.p95, changePercent: Math.round((stats.p95 / baseline.stats.p95 - 1) * 100), threshold: this.regressionThreshold, severity: stats.p95 > baseline.stats.p95 * 2 ? 'critical' : 'warning' });
      }
      if (stats.mean > baseline.stats.mean * this.regressionThreshold) {
        regressions.push({ metric: 'mean_latency', baseline: baseline.stats.mean, current: stats.mean, changePercent: Math.round((stats.mean / baseline.stats.mean - 1) * 100), threshold: this.regressionThreshold, severity: 'warning' });
      }
      if (memoryDelta > baseline.memoryDeltaMB * 2 && baseline.memoryDeltaMB > 0) {
        regressions.push({ metric: 'memory', baseline: baseline.memoryDeltaMB, current: memoryDelta, changePercent: Math.round((memoryDelta / baseline.memoryDeltaMB - 1) * 100), threshold: 2.0, severity: 'warning' });
      }
    }

    const result: BenchmarkResult = {
      name: config.name, latency: stats, throughput, memoryDeltaMB: memoryDelta,
      timestamp: new Date().toISOString(), passed: regressions.filter(r => r.severity === 'critical').length === 0,
      regressions,
    };

    this.history.push(result);
    return result;
  }

  async runSuite(configs: BenchmarkConfig[]): Promise<BenchmarkResult[]> {
    const results: BenchmarkResult[] = [];
    for (const config of configs) results.push(await this.runBenchmark(config));
    return results;
  }

  // Baselines
  setBaseline(name: string, result: BenchmarkResult): void {
    this.baselines.set(name, {
      name, stats: result.latency, throughput: result.throughput,
      memoryDeltaMB: result.memoryDeltaMB, recordedAt: new Date().toISOString(),
    });
  }

  getBaseline(name: string): Baseline | undefined { return this.baselines.get(name); }

  // Load simulation
  async simulateLoad(fn: () => Promise<void>, opts: { concurrency: number; durationMs: number; rampUpMs?: number }): Promise<{
    totalRequests: number; successfulRequests: number; failedRequests: number;
    rps: number; latency: BenchmarkStats; errorRate: number;
  }> {
    const start = Date.now();
    const durations: number[] = [];
    let successful = 0, failed = 0;
    const rampUp = opts.rampUpMs ?? 0;

    const worker = async (delay: number) => {
      if (delay > 0) await new Promise(r => setTimeout(r, delay));
      while (Date.now() - start < opts.durationMs) {
        const s = performance.now();
        try { await fn(); successful++; } catch { failed++; }
        durations.push(performance.now() - s);
      }
    };

    const workers = Array.from({ length: opts.concurrency }, (_, i) =>
      worker(rampUp > 0 ? (i * rampUp / opts.concurrency) : 0),
    );
    await Promise.allSettled(workers);

    const total = successful + failed;
    const elapsed = Date.now() - start;
    return {
      totalRequests: total, successfulRequests: successful, failedRequests: failed,
      rps: Math.round(total / (elapsed / 1000) * 100) / 100,
      latency: this.calculateStats(durations),
      errorRate: total > 0 ? Math.round(failed / total * 10000) / 100 : 0,
    };
  }

  // Trend data
  getTrend(benchmarkName: string, limit = 20): Array<{ timestamp: string; mean: number; p95: number; throughput: number }> {
    return this.history.filter(r => r.name === benchmarkName).slice(-limit).map(r => ({
      timestamp: r.timestamp, mean: r.latency.mean, p95: r.latency.p95, throughput: r.throughput,
    }));
  }

  getHistory(limit = 50): BenchmarkResult[] { return this.history.slice(-limit); }

  private calculateStats(durations: number[]): BenchmarkStats {
    if (durations.length === 0) return { mean: 0, median: 0, p50: 0, p95: 0, p99: 0, min: 0, max: 0, stddev: 0, samples: 0 };
    const sorted = [...durations].sort((a, b) => a - b);
    const first = sorted[0]!;
    const last = sorted[sorted.length - 1]!;
    const mean = sorted.reduce((a, b) => a + b, 0) / sorted.length;
    const variance = sorted.reduce((s, d) => s + Math.pow(d - mean, 2), 0) / sorted.length;
    return {
      mean: Math.round(mean * 100) / 100,
      median: sorted[Math.floor(sorted.length / 2)] ?? last,
      p50: sorted[Math.floor(sorted.length * 0.5)] ?? last,
      p95: sorted[Math.floor(sorted.length * 0.95)] ?? last,
      p99: sorted[Math.floor(sorted.length * 0.99)] ?? last,
      min: first,
      max: last,
      stddev: Math.round(Math.sqrt(variance) * 100) / 100,
      samples: sorted.length,
    };
  }
}

let benchEngine: PerformanceBenchmarkEngine | null = null;
export function getBenchmarkEngine(): PerformanceBenchmarkEngine {
  if (!benchEngine) benchEngine = new PerformanceBenchmarkEngine();
  return benchEngine;
}
