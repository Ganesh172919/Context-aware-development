import { performance } from 'perf_hooks';
import { createLogger } from '../core/logging/logger.js';

export interface BenchmarkResult {
  name: string;
  iterations: number;
  totalMs: number;
  avgMs: number;
  minMs: number;
  maxMs: number;
  p95Ms: number;
}

export class BenchmarkEngine {
  private static instance: BenchmarkEngine;
  private logger = createLogger('benchmark-engine');
  private results: Map<string, BenchmarkResult> = new Map();

  private constructor() {}

  public static getInstance(): BenchmarkEngine {
    if (!BenchmarkEngine.instance) {
      BenchmarkEngine.instance = new BenchmarkEngine();
    }
    return BenchmarkEngine.instance;
  }

  public async runBenchmark(
    name: string,
    testFn: () => Promise<void> | void,
    iterations: number = 1000,
    warmup: number = 100
  ): Promise<BenchmarkResult> {
    const runIterations = Math.max(1, Math.floor(iterations));
    const warmupIterations = Math.max(0, Math.floor(warmup));

    this.logger.info('Starting benchmark suite', { name, iterations: runIterations, warmup: warmupIterations });

    // Warmup phase
    for (let i = 0; i < warmupIterations; i++) {
        await testFn();
    }

    const times: number[] = [];
    let totalMs = 0;

    // Execution phase
    for (let i = 0; i < runIterations; i++) {
        const start = performance.now();
        await testFn();
        const end = performance.now();
        
        const duration = end - start;
        times.push(duration);
        totalMs += duration;
    }

    times.sort((a, b) => a - b);
    
    // Calculate P95
    const p95Index = Math.floor(times.length * 0.95);
    
    const result: BenchmarkResult = {
      name,
      iterations: runIterations,
      totalMs,
      avgMs: totalMs / runIterations,
      minMs: times[0] ?? 0,
      maxMs: times[times.length - 1] ?? 0,
      p95Ms: times[p95Index] ?? (times[times.length - 1] ?? 0)
    };

    this.results.set(name, result);

    this.logger.info(`Benchmark [${name}] completed`, {
      resultType: 'benchmark',
      ...result 
    });

    return result;
  }

  public getResults(): BenchmarkResult[] {
    return Array.from(this.results.values());
  }
}

export const benchmarkEngine = BenchmarkEngine.getInstance();
