/**
 * Health Manager — Centralized health aggregation across all platform sub-systems.
 *
 * Collects health status from registered service probes, aggregates results,
 * and exposes a unified health endpoint with dependency tracking, latency
 * measurement, and degradation detection.
 */

// ── Types ──────────────────────────────────────────────────────────────────

export type HealthStatus = 'healthy' | 'degraded' | 'unhealthy' | 'unknown';

export interface HealthProbeResult {
  readonly name: string;
  readonly status: HealthStatus;
  readonly latencyMs: number;
  readonly message?: string;
  readonly metadata?: Record<string, unknown>;
  readonly timestamp: number;
}

export interface HealthProbe {
  readonly name: string;
  readonly critical: boolean;
  readonly timeoutMs: number;
  check(): Promise<HealthProbeResult>;
}

export interface AggregatedHealth {
  readonly status: HealthStatus;
  readonly uptime: number;
  readonly version: string;
  readonly timestamp: number;
  readonly probes: ReadonlyArray<HealthProbeResult>;
  readonly degradedCount: number;
  readonly unhealthyCount: number;
  readonly totalLatencyMs: number;
}

export interface HealthManagerConfig {
  readonly version: string;
  readonly defaultTimeoutMs: number;
  readonly cacheDurationMs: number;
  readonly parallelChecks: boolean;
}

// ── Default Config ─────────────────────────────────────────────────────────

const DEFAULT_CONFIG: HealthManagerConfig = {
  version: '1.0.0',
  defaultTimeoutMs: 5000,
  cacheDurationMs: 10000,
  parallelChecks: true,
};

// ── Health Manager ─────────────────────────────────────────────────────────

export class HealthManager {
  private readonly probes: Map<string, HealthProbe> = new Map();
  private readonly config: HealthManagerConfig;
  private readonly startTime: number;
  private cachedResult: AggregatedHealth | null = null;
  private cacheTimestamp = 0;
  private readonly history: AggregatedHealth[] = [];
  private readonly maxHistory = 100;

  constructor(config: Partial<HealthManagerConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.startTime = Date.now();
  }

  /** Register a health probe for a sub-system. */
  registerProbe(probe: HealthProbe): void {
    if (this.probes.has(probe.name)) {
      throw new Error(`Health probe '${probe.name}' is already registered.`);
    }
    this.probes.set(probe.name, probe);
  }

  /** Unregister a health probe. */
  unregisterProbe(name: string): boolean {
    return this.probes.delete(name);
  }

  /** List all registered probe names. */
  getRegisteredProbes(): string[] {
    return Array.from(this.probes.keys());
  }

  /** Run a single probe with timeout protection. */
  private async runProbe(probe: HealthProbe): Promise<HealthProbeResult> {
    const timeout = probe.timeoutMs || this.config.defaultTimeoutMs;
    const start = Date.now();

    try {
      const result = await Promise.race<HealthProbeResult>([
        probe.check(),
        new Promise<HealthProbeResult>((_, reject) =>
          setTimeout(() => reject(new Error(`Probe '${probe.name}' timed out after ${timeout}ms`)), timeout)
        ),
      ]);
      return result;
    } catch (err) {
      return {
        name: probe.name,
        status: 'unhealthy',
        latencyMs: Date.now() - start,
        message: err instanceof Error ? err.message : String(err),
        timestamp: Date.now(),
      };
    }
  }

  /** Aggregate individual probe results into an overall status. */
  private aggregate(results: HealthProbeResult[]): AggregatedHealth {
    let degradedCount = 0;
    let unhealthyCount = 0;
    let totalLatency = 0;
    let hasCriticalFailure = false;

    for (const result of results) {
      totalLatency += result.latencyMs;
      if (result.status === 'degraded') degradedCount++;
      if (result.status === 'unhealthy') {
        unhealthyCount++;
        const probe = this.probes.get(result.name);
        if (probe?.critical) hasCriticalFailure = true;
      }
    }

    let overallStatus: HealthStatus = 'healthy';
    if (hasCriticalFailure || unhealthyCount > results.length / 2) {
      overallStatus = 'unhealthy';
    } else if (unhealthyCount > 0 || degradedCount > 0) {
      overallStatus = 'degraded';
    }

    return {
      status: overallStatus,
      uptime: Date.now() - this.startTime,
      version: this.config.version,
      timestamp: Date.now(),
      probes: results,
      degradedCount,
      unhealthyCount,
      totalLatencyMs: totalLatency,
    };
  }

  /**
   * Check the health of all registered probes.
   * Returns cached results if within the cache window.
   */
  async check(force = false): Promise<AggregatedHealth> {
    // Return cached result if still valid
    if (!force && this.cachedResult && Date.now() - this.cacheTimestamp < this.config.cacheDurationMs) {
      return this.cachedResult;
    }

    const probeArray = Array.from(this.probes.values());

    if (probeArray.length === 0) {
      const empty: AggregatedHealth = {
        status: 'healthy',
        uptime: Date.now() - this.startTime,
        version: this.config.version,
        timestamp: Date.now(),
        probes: [],
        degradedCount: 0,
        unhealthyCount: 0,
        totalLatencyMs: 0,
      };
      this.cachedResult = empty;
      this.cacheTimestamp = Date.now();
      return empty;
    }

    let results: HealthProbeResult[];

    if (this.config.parallelChecks) {
      results = await Promise.all(probeArray.map((p) => this.runProbe(p)));
    } else {
      results = [];
      for (const probe of probeArray) {
        results.push(await this.runProbe(probe));
      }
    }

    const aggregated = this.aggregate(results);

    // Cache and store history
    this.cachedResult = aggregated;
    this.cacheTimestamp = Date.now();
    this.history.push(aggregated);
    if (this.history.length > this.maxHistory) {
      this.history.shift();
    }

    return aggregated;
  }

  /** Check only a specific probe by name. */
  async checkProbe(name: string): Promise<HealthProbeResult> {
    const probe = this.probes.get(name);
    if (!probe) {
      throw new Error(`Health probe '${name}' is not registered.`);
    }
    return this.runProbe(probe);
  }

  /** Get recent health history. */
  getHistory(limit = 10): ReadonlyArray<AggregatedHealth> {
    return this.history.slice(-limit);
  }

  /** Get uptime in milliseconds. */
  getUptime(): number {
    return Date.now() - this.startTime;
  }

  /** Create a simple liveness probe (always healthy). */
  static createLivenessProbe(): HealthProbe {
    return {
      name: 'liveness',
      critical: true,
      timeoutMs: 1000,
      async check(): Promise<HealthProbeResult> {
        return {
          name: 'liveness',
          status: 'healthy',
          latencyMs: 0,
          timestamp: Date.now(),
        };
      },
    };
  }

  /** Create a probe that checks memory usage. */
  static createMemoryProbe(thresholdMb = 512): HealthProbe {
    return {
      name: 'memory',
      critical: false,
      timeoutMs: 1000,
      async check(): Promise<HealthProbeResult> {
        const used = process.memoryUsage();
        const heapUsedMb = used.heapUsed / 1024 / 1024;
        const rssMb = used.rss / 1024 / 1024;
        const status: HealthStatus = heapUsedMb > thresholdMb ? 'degraded' : 'healthy';

        return {
          name: 'memory',
          status,
          latencyMs: 0,
          message: `Heap: ${heapUsedMb.toFixed(1)}MB, RSS: ${rssMb.toFixed(1)}MB`,
          metadata: { heapUsedMb, rssMb, thresholdMb },
          timestamp: Date.now(),
        };
      },
    };
  }

  /** Create a probe that checks event loop lag. */
  static createEventLoopProbe(maxLagMs = 100): HealthProbe {
    return {
      name: 'event-loop',
      critical: false,
      timeoutMs: 2000,
      async check(): Promise<HealthProbeResult> {
        const start = Date.now();
        await new Promise((resolve) => setTimeout(resolve, 0));
        const lag = Date.now() - start;
        const status: HealthStatus = lag > maxLagMs ? 'degraded' : 'healthy';

        return {
          name: 'event-loop',
          status,
          latencyMs: lag,
          message: `Event loop lag: ${lag}ms`,
          metadata: { lagMs: lag, maxLagMs },
          timestamp: Date.now(),
        };
      },
    };
  }
}

// ── Singleton ──────────────────────────────────────────────────────────────

let instance: HealthManager | null = null;

export function getHealthManager(config?: Partial<HealthManagerConfig>): HealthManager {
  if (!instance) {
    instance = new HealthManager(config);
    // Register default probes
    instance.registerProbe(HealthManager.createLivenessProbe());
    instance.registerProbe(HealthManager.createMemoryProbe());
    instance.registerProbe(HealthManager.createEventLoopProbe());
  }
  return instance;
}
