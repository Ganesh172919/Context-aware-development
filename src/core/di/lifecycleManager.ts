/**
 * DI Lifecycle Manager — Enhanced lifecycle management for the DI container.
 *
 * Extends the existing DIContainer with:
 *   - Startup hooks (initialize services in dependency order)
 *   - Health check integration (per-service health probes)
 *   - Graceful shutdown with configurable timeout
 *   - Service dependency declarations for ordered init/shutdown
 *   - Readiness and liveness probe support
 *   - Service restart capability
 *
 * Usage:
 *   const lifecycle = getLifecycleManager();
 *   lifecycle.registerService('db', {
 *     factory: () => createDbPool(),
 *     disposer: (pool) => pool.end(),
 *     healthCheck: (pool) => pool.query('SELECT 1'),
 *     dependencies: [],
 *   });
 *   await lifecycle.startAll();
 *   // ... app running ...
 *   await lifecycle.shutdown();
 */

import { createLogger } from '../logging/logger.js';
import { getContainer, type DIContainer } from './container.js';

const log = createLogger('lifecycle-manager');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ServicePhase = 'infrastructure' | 'core' | 'application' | 'presentation';

export type ServiceState = 'registered' | 'starting' | 'running' | 'stopping' | 'stopped' | 'failed';

export interface ManagedServiceConfig<T = unknown> {
  /** Factory to create the service instance. */
  factory: () => T | Promise<T>;
  /** Cleanup function called during shutdown. */
  disposer?: (instance: T) => void | Promise<void>;
  /** Health check function — should throw on failure. */
  healthCheck?: (instance: T) => Promise<void>;
  /** Service keys this service depends on. */
  dependencies?: string[];
  /** Lifecycle phase for ordering. Default: 'application'. */
  phase?: ServicePhase;
  /** Tags for grouping. */
  tags?: string[];
  /** Whether the service is critical (failure stops startup). Default: true. */
  critical?: boolean;
  /** Startup timeout in ms. Default: 30_000. */
  startupTimeoutMs?: number;
}

export interface ServiceStatus {
  key: string;
  state: ServiceState;
  phase: ServicePhase;
  healthy: boolean;
  startedAt: string | null;
  lastHealthCheck: string | null;
  dependencies: string[];
  error: string | null;
}

export interface LifecycleReport {
  state: 'idle' | 'starting' | 'running' | 'shutting_down' | 'stopped';
  services: ServiceStatus[];
  startedAt: string | null;
  uptime: number;
  ready: boolean;
  live: boolean;
}

// ---------------------------------------------------------------------------
// Phase ordering
// ---------------------------------------------------------------------------

const PHASE_ORDER: Record<ServicePhase, number> = {
  infrastructure: 0,
  core: 1,
  application: 2,
  presentation: 3,
};

// ---------------------------------------------------------------------------
// Internal service record
// ---------------------------------------------------------------------------

interface ManagedService<T = unknown> {
  key: string;
  config: ManagedServiceConfig<T>;
  instance: T | null;
  state: ServiceState;
  phase: ServicePhase;
  startedAt: string | null;
  lastHealthCheck: string | null;
  error: string | null;
}

// ---------------------------------------------------------------------------
// Lifecycle Manager
// ---------------------------------------------------------------------------

export class LifecycleManager {
  private services = new Map<string, ManagedService>();
  private state: 'idle' | 'starting' | 'running' | 'shutting_down' | 'stopped' = 'idle';
  private startedAt: string | null = null;
  private healthCheckInterval: ReturnType<typeof setInterval> | null = null;
  private readonly container: DIContainer;

  constructor(container?: DIContainer) {
    this.container = container ?? getContainer();
  }

  /**
   * Register a managed service.
   */
  register<T>(key: string, config: ManagedServiceConfig<T>): void {
    if (this.state !== 'idle' && this.state !== 'running') {
      throw new Error(`Cannot register services in state: ${this.state}`);
    }

    this.services.set(key, {
      key,
      config: config as ManagedServiceConfig,
      instance: null,
      state: 'registered',
      phase: config.phase ?? 'application',
      startedAt: null,
      lastHealthCheck: null,
      error: null,
    });

    // Also register in DI container
    this.container.register(key, config.factory as () => unknown, {
      ...(config.disposer
        ? {
          disposer: async () => {
            const instance = this.container.resolve<unknown>(key);
            await config.disposer!(instance as T);
          },
        }
        : {}),
      ...(config.tags ? { tags: config.tags } : {}),
    });

    log.debug('Service registered', { key, phase: config.phase ?? 'application' });
  }

  /**
   * Start all registered services in dependency and phase order.
   */
  async startAll(): Promise<void> {
    this.state = 'starting';
    this.startedAt = new Date().toISOString();
    log.info('Starting all managed services');

    // Sort by phase, then topologically within phase
    const sorted = this.getStartupOrder();

    for (const key of sorted) {
      const service = this.services.get(key)!;
      try {
        service.state = 'starting';
        const timeoutMs = service.config.startupTimeoutMs ?? 30_000;

        const instance = await Promise.race([
          service.config.factory(),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error(`Startup timeout (${timeoutMs}ms)`)), timeoutMs),
          ),
        ]);

        service.instance = instance;
        service.state = 'running';
        service.startedAt = new Date().toISOString();

        log.info('Service started', { key, phase: service.phase });
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        service.state = 'failed';
        service.error = error;

        log.error('Service failed to start', err instanceof Error ? err : undefined, { key });

        if (service.config.critical !== false) {
          this.state = 'stopped';
          throw new Error(`Critical service '${key}' failed to start: ${error}`);
        }
      }
    }

    this.state = 'running';

    // Start periodic health checks
    this.healthCheckInterval = setInterval(() => void this.runHealthChecks(), 30_000);
    if (this.healthCheckInterval.unref) this.healthCheckInterval.unref();

    log.info('All services started', { count: sorted.length });
  }

  /**
   * Graceful shutdown of all services in reverse order.
   */
  async shutdown(timeoutMs: number = 30_000): Promise<void> {
    if (this.state === 'stopped' || this.state === 'shutting_down') return;

    this.state = 'shutting_down';
    log.info('Shutting down managed services');

    if (this.healthCheckInterval) {
      clearInterval(this.healthCheckInterval);
      this.healthCheckInterval = null;
    }

    const sorted = this.getStartupOrder().reverse();
    const shutdownStart = Date.now();

    for (const key of sorted) {
      if (Date.now() - shutdownStart > timeoutMs) {
        log.warn('Shutdown timeout reached, forcing stop', {
          remaining: sorted.length - sorted.indexOf(key),
        });
        break;
      }

      const service = this.services.get(key)!;
      if (service.state !== 'running') continue;

      try {
        service.state = 'stopping';

        if (service.config.disposer && service.instance) {
          await service.config.disposer(service.instance);
        }

        service.state = 'stopped';
        service.instance = null;
        log.debug('Service stopped', { key });
      } catch (err) {
        service.state = 'failed';
        service.error = err instanceof Error ? err.message : String(err);
        log.error('Service failed to stop', err instanceof Error ? err : undefined, { key });
      }
    }

    this.state = 'stopped';
    log.info('All services shut down');
  }

  /**
   * Run health checks on all running services.
   */
  async runHealthChecks(): Promise<Map<string, boolean>> {
    const results = new Map<string, boolean>();

    for (const [key, service] of this.services) {
      if (service.state !== 'running' || !service.config.healthCheck || !service.instance) {
        results.set(key, service.state === 'running');
        continue;
      }

      try {
        await service.config.healthCheck(service.instance);
        service.lastHealthCheck = new Date().toISOString();
        results.set(key, true);
      } catch (err) {
        service.lastHealthCheck = new Date().toISOString();
        service.error = err instanceof Error ? err.message : String(err);
        results.set(key, false);
        log.warn('Health check failed', { key, error: service.error });
      }
    }

    return results;
  }

  /**
   * Readiness probe — all critical services must be running.
   */
  isReady(): boolean {
    if (this.state !== 'running') return false;

    for (const service of this.services.values()) {
      if (service.config.critical !== false && service.state !== 'running') {
        return false;
      }
    }
    return true;
  }

  /**
   * Liveness probe — the lifecycle manager itself is functional.
   */
  isLive(): boolean {
    return this.state === 'running' || this.state === 'starting';
  }

  /**
   * Get a comprehensive lifecycle report.
   */
  getReport(): LifecycleReport {
    const services: ServiceStatus[] = [...this.services.values()].map((s) => ({
      key: s.key,
      state: s.state,
      phase: s.phase,
      healthy: s.state === 'running',
      startedAt: s.startedAt,
      lastHealthCheck: s.lastHealthCheck,
      dependencies: s.config.dependencies ?? [],
      error: s.error,
    }));

    return {
      state: this.state,
      services,
      startedAt: this.startedAt,
      uptime: this.startedAt ? Date.now() - new Date(this.startedAt).getTime() : 0,
      ready: this.isReady(),
      live: this.isLive(),
    };
  }

  /**
   * Get the status of a specific service.
   */
  getServiceStatus(key: string): ServiceStatus | undefined {
    const s = this.services.get(key);
    if (!s) return undefined;
    return {
      key: s.key,
      state: s.state,
      phase: s.phase,
      healthy: s.state === 'running',
      startedAt: s.startedAt,
      lastHealthCheck: s.lastHealthCheck,
      dependencies: s.config.dependencies ?? [],
      error: s.error,
    };
  }

  /**
   * Clear all services (for testing).
   */
  clear(): void {
    if (this.healthCheckInterval) {
      clearInterval(this.healthCheckInterval);
      this.healthCheckInterval = null;
    }
    this.services.clear();
    this.state = 'idle';
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  private getStartupOrder(): string[] {
    const result: string[] = [];
    const visited = new Set<string>();
    const visiting = new Set<string>();

    // Group by phase
    const byPhase = new Map<ServicePhase, string[]>();
    for (const [key, service] of this.services) {
      const phase = service.phase;
      const group = byPhase.get(phase) ?? [];
      group.push(key);
      byPhase.set(phase, group);
    }

    // Process phases in order
    const phases: ServicePhase[] = ['infrastructure', 'core', 'application', 'presentation'];
    for (const phase of phases) {
      const keys = byPhase.get(phase) ?? [];
      for (const key of keys) {
        this.topoVisit(key, visited, visiting, result);
      }
    }

    return result;
  }

  private topoVisit(key: string, visited: Set<string>, visiting: Set<string>, result: string[]): void {
    if (visited.has(key)) return;
    if (visiting.has(key)) {
      throw new Error(`Circular dependency detected involving: ${key}`);
    }

    visiting.add(key);
    const service = this.services.get(key);
    if (service) {
      for (const dep of service.config.dependencies ?? []) {
        this.topoVisit(dep, visited, visiting, result);
      }
    }
    visiting.delete(key);
    visited.add(key);
    result.push(key);
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: LifecycleManager | null = null;

export function getLifecycleManager(): LifecycleManager {
  if (!_instance) {
    _instance = new LifecycleManager();
  }
  return _instance;
}

export function resetLifecycleManager(): void {
  if (_instance) {
    _instance.clear();
    _instance = null;
  }
}
