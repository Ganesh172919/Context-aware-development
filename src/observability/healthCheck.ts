/**
 * Health Check Endpoints
 *
 * Provides three health check levels:
 *   - /health         → basic "alive" check (always 200 if process is running)
 *   - /health/ready   → dependency checks (DB, cache, queues)
 *   - /health/live    → liveness probe (not deadlocked)
 *
 * Designed for Kubernetes probes and load balancer health checks.
 */
import { createLogger } from '../core/logging/logger.js';

const log = createLogger('health-check');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface HealthCheckResult {
  status: 'healthy' | 'degraded' | 'unhealthy';
  timestamp: string;
  uptime: number;
  version: string;
  checks: DependencyCheck[];
}

export interface DependencyCheck {
  name: string;
  status: 'ok' | 'warn' | 'fail';
  responseTimeMs: number;
  message?: string;
}

type CheckFn = () => Promise<DependencyCheck>;

// ---------------------------------------------------------------------------
// Health Check Registry
// ---------------------------------------------------------------------------

export class HealthChecker {
  private checks: Map<string, CheckFn> = new Map();
  private startTime: number;
  private version: string;

  constructor(version?: string) {
    this.startTime = Date.now();
    this.version = version ?? '0.0.0';
  }

  /**
   * Register a dependency health check.
   */
  registerCheck(name: string, checkFn: CheckFn): void {
    this.checks.set(name, checkFn);
  }

  /**
   * Basic alive check — always healthy if we can run.
   */
  alive(): { status: 'healthy'; timestamp: string; uptime: number } {
    return {
      status: 'healthy',
      timestamp: new Date().toISOString(),
      uptime: Math.round((Date.now() - this.startTime) / 1000),
    };
  }

  /**
   * Readiness check — runs all registered dependency checks.
   */
  async ready(): Promise<HealthCheckResult> {
    const checks: DependencyCheck[] = [];
    let overallStatus: HealthCheckResult['status'] = 'healthy';

    for (const [name, checkFn] of this.checks.entries()) {
      const start = performance.now();
      try {
        const result = await Promise.race([
          checkFn(),
          new Promise<DependencyCheck>((resolve) =>
            setTimeout(
              () => resolve({ name, status: 'fail', responseTimeMs: 5000, message: 'Timeout' }),
              5000,
            ),
          ),
        ]);
        result.responseTimeMs = Math.round(performance.now() - start);
        checks.push(result);

        if (result.status === 'fail') overallStatus = 'unhealthy';
        else if (result.status === 'warn' && overallStatus === 'healthy') overallStatus = 'degraded';
      } catch (err) {
        checks.push({
          name,
          status: 'fail',
          responseTimeMs: Math.round(performance.now() - start),
          message: err instanceof Error ? err.message : String(err),
        });
        overallStatus = 'unhealthy';
      }
    }

    return {
      status: overallStatus,
      timestamp: new Date().toISOString(),
      uptime: Math.round((Date.now() - this.startTime) / 1000),
      version: this.version,
      checks,
    };
  }

  /**
   * Liveness check — ensures the process isn't deadlocked.
   * Uses a timer to detect event-loop stalls.
   */
  async live(): Promise<{ status: 'healthy' | 'unhealthy'; eventLoopDelayMs: number }> {
    const start = performance.now();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    const delay = Math.round(performance.now() - start);

    // If event loop delay is > 1000ms, something is very wrong
    const status = delay < 1000 ? 'healthy' : 'unhealthy';

    if (status === 'unhealthy') {
      log.error('Event loop stall detected', undefined, { eventLoopDelayMs: delay });
    }

    return { status, eventLoopDelayMs: delay };
  }
}

// ---------------------------------------------------------------------------
// Common dependency checks
// ---------------------------------------------------------------------------

/**
 * Create a check for file system access.
 */
export function createFileSystemCheck(testPath: string): CheckFn {
  return async () => {
    try {
      const { stat } = await import('node:fs/promises');
      await stat(testPath);
      return { name: 'filesystem', status: 'ok', responseTimeMs: 0 };
    } catch {
      return { name: 'filesystem', status: 'fail', responseTimeMs: 0, message: `Cannot access ${testPath}` };
    }
  };
}

/**
 * Create a check for memory usage.
 */
export function createMemoryCheck(maxMb = 512): CheckFn {
  return async () => {
    const used = process.memoryUsage();
    const heapMb = Math.round(used.heapUsed / 1024 / 1024);
    const status = heapMb > maxMb ? 'warn' : 'ok';
    return {
      name: 'memory',
      status,
      responseTimeMs: 0,
      message: `Heap: ${heapMb}MB / ${maxMb}MB limit`,
    };
  };
}

/**
 * Create a check for disk space.
 */
export function createDiskSpaceCheck(path: string, minFreeMb = 100): CheckFn {
  return async () => {
    try {
      const { statfs } = await import('node:fs/promises');
      const stats = await statfs(path);
      const freeMb = Math.round((Number(stats.bfree) * Number(stats.bsize)) / 1024 / 1024);
      const status = freeMb < minFreeMb ? 'warn' : 'ok';
      return {
        name: 'disk_space',
        status,
        responseTimeMs: 0,
        message: `Free: ${freeMb}MB (min: ${minFreeMb}MB)`,
      };
    } catch {
      return { name: 'disk_space', status: 'warn', responseTimeMs: 0, message: 'Could not check disk space' };
    }
  };
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: HealthChecker | null = null;

export function getHealthChecker(version?: string): HealthChecker {
  if (!_instance) {
    _instance = new HealthChecker(version);
  }
  return _instance;
}

export function resetHealthChecker(): void {
  _instance = null;
}
