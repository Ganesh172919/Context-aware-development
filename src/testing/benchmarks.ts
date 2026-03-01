/**
 * Performance Benchmarks
 *
 * Micro-benchmark runner for critical path operations:
 *  - Context retrieval latency
 *  - Agent planning overhead
 *  - Config loading time
 *  - Validation pipeline throughput
 *  - Rate limiter operations
 *
 * Reports: p50, p95, p99, min, max, ops/sec
 */
import { createLogger } from '../core/logging/logger.js';

const log = createLogger('benchmarks');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface BenchmarkResult {
  name: string;
  iterations: number;
  totalMs: number;
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  minMs: number;
  maxMs: number;
  opsPerSec: number;
}

export interface BenchmarkSuite {
  name: string;
  results: BenchmarkResult[];
  totalDurationMs: number;
  timestamp: string;
}

// ---------------------------------------------------------------------------
// Benchmark runner
// ---------------------------------------------------------------------------

/**
 * Run a single benchmark.
 */
export async function benchmark(
  name: string,
  fn: () => void | Promise<void>,
  options?: { iterations?: number; warmup?: number },
): Promise<BenchmarkResult> {
  const iterations = options?.iterations ?? 1000;
  const warmup = options?.warmup ?? 10;

  // Warmup
  for (let i = 0; i < warmup; i++) {
    await fn();
  }

  // Collect timings
  const timings: number[] = [];

  for (let i = 0; i < iterations; i++) {
    const start = performance.now();
    await fn();
    const elapsed = performance.now() - start;
    timings.push(elapsed);
  }

  // Sort for percentile calculations
  timings.sort((a, b) => a - b);

  const totalMs = timings.reduce((sum, t) => sum + t, 0);
  const result: BenchmarkResult = {
    name,
    iterations,
    totalMs: Math.round(totalMs * 100) / 100,
    avgMs: Math.round((totalMs / iterations) * 1000) / 1000,
    p50Ms: Math.round(percentile(timings, 50) * 1000) / 1000,
    p95Ms: Math.round(percentile(timings, 95) * 1000) / 1000,
    p99Ms: Math.round(percentile(timings, 99) * 1000) / 1000,
    minMs: Math.round(timings[0]! * 1000) / 1000,
    maxMs: Math.round(timings[timings.length - 1]! * 1000) / 1000,
    opsPerSec: Math.round(iterations / (totalMs / 1000)),
  };

  log.info(`Benchmark: ${name}`, {
    avgMs: result.avgMs,
    p95Ms: result.p95Ms,
    opsPerSec: result.opsPerSec,
  });

  return result;
}

/**
 * Run a suite of benchmarks.
 */
export async function benchmarkSuite(
  name: string,
  benchmarks: Array<{ name: string; fn: () => void | Promise<void>; iterations?: number }>,
): Promise<BenchmarkSuite> {
  const suiteStart = performance.now();
  const results: BenchmarkResult[] = [];

  for (const bench of benchmarks) {
    const options: { iterations?: number } = {};
    if (bench.iterations !== undefined) options.iterations = bench.iterations;
    const result = await benchmark(bench.name, bench.fn, options);
    results.push(result);
  }

  const totalDurationMs = Math.round(performance.now() - suiteStart);

  const suite: BenchmarkSuite = {
    name,
    results,
    totalDurationMs,
    timestamp: new Date().toISOString(),
  };

  log.info(`Benchmark suite '${name}' completed`, {
    benchmarks: results.length,
    totalDurationMs,
  });

  return suite;
}

/**
 * Format benchmark results as a table.
 */
export function formatResults(suite: BenchmarkSuite): string {
  const header = '| Benchmark | Avg (ms) | P50 (ms) | P95 (ms) | P99 (ms) | Ops/sec |';
  const separator = '|-----------|----------|----------|----------|----------|---------|';

  const rows = suite.results.map((r) =>
    `| ${r.name.padEnd(9)} | ${pad(r.avgMs)} | ${pad(r.p50Ms)} | ${pad(r.p95Ms)} | ${pad(r.p99Ms)} | ${pad(r.opsPerSec, 7)} |`,
  );

  return [
    `# ${suite.name}`,
    `Timestamp: ${suite.timestamp}`,
    `Total Duration: ${suite.totalDurationMs}ms`,
    '',
    header,
    separator,
    ...rows,
  ].join('\n');
}

/**
 * Compare two benchmark runs and report regressions.
 */
export function compareResults(
  baseline: BenchmarkSuite,
  current: BenchmarkSuite,
  regressionThreshold = 0.10,
): Array<{ name: string; baselineMs: number; currentMs: number; changePercent: number; regression: boolean }> {
  const comparisons: Array<{
    name: string;
    baselineMs: number;
    currentMs: number;
    changePercent: number;
    regression: boolean;
  }> = [];

  for (const currentResult of current.results) {
    const baselineResult = baseline.results.find((r) => r.name === currentResult.name);
    if (!baselineResult) continue;

    const changePercent = (currentResult.p95Ms - baselineResult.p95Ms) / baselineResult.p95Ms;
    comparisons.push({
      name: currentResult.name,
      baselineMs: baselineResult.p95Ms,
      currentMs: currentResult.p95Ms,
      changePercent: Math.round(changePercent * 10000) / 100,
      regression: changePercent > regressionThreshold,
    });
  }

  return comparisons;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function percentile(sorted: number[], pct: number): number {
  const index = Math.ceil((pct / 100) * sorted.length) - 1;
  return sorted[Math.max(0, index)]!;
}

function pad(value: number, width = 8): string {
  return String(value).padStart(width);
}
