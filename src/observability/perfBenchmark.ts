import { createLogger } from '../core/logging/logger.js';
import { getEventBus } from '../core/events/eventBus.js';

const log = createLogger('perf-benchmark');

export interface PerfBenchmarkResult {
  name: string;
  iterations: number;
  durationMs: number;
  opsPerSecond: number;
}

export interface PerfBenchmarkReport {
  ranAt: string;
  results: PerfBenchmarkResult[];
}

export class PerfBenchmark {
  run(options?: { iterations?: number }): PerfBenchmarkReport {
    const iterations = Math.max(1_000, Math.floor(options?.iterations ?? 10_000));
    const results: PerfBenchmarkResult[] = [];

    results.push(this.benchEventBusEmit(iterations));
    results.push(this.benchLogger(iterations));

    const report: PerfBenchmarkReport = { ranAt: new Date().toISOString(), results };
    log.info('perf.report', { results: results.map((r) => ({ name: r.name, ops: Math.round(r.opsPerSecond) })) });
    return report;
  }

  private benchEventBusEmit(iterations: number): PerfBenchmarkResult {
    const bus = getEventBus();
    const subId = bus.on('*', () => {});

    const start = performance.now();
    for (let i = 0; i < iterations; i++) {
      bus.emitSync('perf.tick', { timestamp: new Date().toISOString(), i });
    }
    const durationMs = performance.now() - start;

    bus.off(subId);

    const opsPerSecond = durationMs > 0 ? (iterations / durationMs) * 1000 : iterations;
    return { name: 'eventBus.emitSync', iterations, durationMs, opsPerSecond };
  }

  private benchLogger(iterations: number): PerfBenchmarkResult {
    const start = performance.now();
    for (let i = 0; i < iterations; i++) {
      // Use trace-level to minimize IO cost; logger will still format.
      log.trace('bench', { i });
    }
    const durationMs = performance.now() - start;
    const opsPerSecond = durationMs > 0 ? (iterations / durationMs) * 1000 : iterations;
    return { name: 'logger.trace', iterations, durationMs, opsPerSecond };
  }
}

let _bench: PerfBenchmark | null = null;

export function getPerfBenchmark(): PerfBenchmark {
  if (!_bench) _bench = new PerfBenchmark();
  return _bench;
}

export function resetPerfBenchmark(): void {
  _bench = null;
}

