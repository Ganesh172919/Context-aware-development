/**
 * Service Registry
 *
 * Dynamic service discovery layer built on top of the DI container.
 * Adds health-aware routing, service metadata, and live service catalogs.
 *
 * Features:
 *   - Service registration with health checks
 *   - Service discovery by capability/tag
 *   - Health-aware request routing
 *   - Service metadata and versioning
 *   - Live service catalog API
 *   - Graceful degradation when services are unhealthy
 *
 * Usage:
 *   const registry = getServiceRegistry();
 *   registry.registerService({
 *     name: 'billing',
 *     version: '1.0.0',
 *     capabilities: ['subscription', 'metering'],
 *     healthCheck: async () => true,
 *   });
 *   const service = registry.discover('billing');
 */

import { createLogger } from '../logging/logger.js';
import { getContainer } from './container.js';
import { getEventBus, type BaseEvent } from '../events/eventBus.js';

const log = createLogger('service-registry');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type HealthStatus = 'healthy' | 'degraded' | 'unhealthy' | 'unknown';

export interface ServiceMetadata {
  /** Unique service name. */
  name: string;
  /** Service version (semver). */
  version: string;
  /** Human-readable description. */
  description?: string;
  /** Capabilities this service provides. */
  capabilities: string[];
  /** Service tags for discovery. */
  tags: string[];
  /** Health check function. */
  healthCheck?: () => Promise<boolean>;
  /** Health check interval in ms. Default: 30000. */
  healthCheckIntervalMs?: number;
  /** DI container key (if backed by a DI service). */
  containerKey?: string;
  /** Service dependencies (other service names). */
  dependencies?: string[];
}

export interface ServiceRecord extends ServiceMetadata {
  /** Current health status. */
  status: HealthStatus;
  /** ISO timestamp of last health check. */
  lastHealthCheck: string | null;
  /** Consecutive healthy check count. */
  healthyStreakCount: number;
  /** Consecutive failed check count. */
  failedStreakCount: number;
  /** ISO timestamp of registration. */
  registeredAt: string;
  /** Total request count (for metrics). */
  requestCount: number;
  /** Total error count (for metrics). */
  errorCount: number;
}

export interface ServiceStatusEvent extends BaseEvent {
  readonly serviceName: string;
  readonly previousStatus: HealthStatus;
  readonly currentStatus: HealthStatus;
}

export interface ServiceRegistryOptions {
  /** Default health check interval in ms. Default: 30000. */
  defaultHealthCheckIntervalMs?: number;
  /** Number of consecutive failures before marking unhealthy. Default: 3. */
  failureThreshold?: number;
  /** Auto-start health checks on registration. Default: true. */
  autoStartChecks?: boolean;
}

// ---------------------------------------------------------------------------
// Implementation
// ---------------------------------------------------------------------------

export class ServiceRegistry {
  private services = new Map<string, ServiceRecord>();
  private healthTimers = new Map<string, ReturnType<typeof setInterval>>();
  private readonly defaultInterval: number;
  private readonly failureThreshold: number;
  private readonly autoStart: boolean;

  constructor(options: ServiceRegistryOptions = {}) {
    this.defaultInterval = options.defaultHealthCheckIntervalMs ?? 30_000;
    this.failureThreshold = options.failureThreshold ?? 3;
    this.autoStart = options.autoStartChecks ?? true;
  }

  /**
   * Register a service with the registry.
   */
  registerService(metadata: ServiceMetadata): this {
    const existing = this.services.get(metadata.name);
    if (existing) {
      log.warn('Service already registered, updating', { name: metadata.name });
      this.stopHealthCheck(metadata.name);
    }

    const record: ServiceRecord = {
      ...metadata,
      status: 'unknown',
      lastHealthCheck: null,
      healthyStreakCount: 0,
      failedStreakCount: 0,
      registeredAt: new Date().toISOString(),
      requestCount: 0,
      errorCount: 0,
    };

    this.services.set(metadata.name, record);

    log.info('Service registered', {
      name: metadata.name,
      version: metadata.version,
      capabilities: metadata.capabilities,
    });

    // Auto-start health checks if configured
    if (this.autoStart && metadata.healthCheck) {
      this.startHealthCheck(metadata.name);
    }

    return this;
  }

  /**
   * Unregister a service.
   */
  unregisterService(name: string): boolean {
    this.stopHealthCheck(name);
    const removed = this.services.delete(name);
    if (removed) {
      log.info('Service unregistered', { name });
    }
    return removed;
  }

  /**
   * Discover a service by name.
   */
  discover(name: string): ServiceRecord | undefined {
    return this.services.get(name);
  }

  /**
   * Discover services by capability.
   */
  discoverByCapability(capability: string): ServiceRecord[] {
    return [...this.services.values()].filter((s) =>
      s.capabilities.includes(capability),
    );
  }

  /**
   * Discover services by tag.
   */
  discoverByTag(tag: string): ServiceRecord[] {
    return [...this.services.values()].filter((s) => s.tags.includes(tag));
  }

  /**
   * Get all healthy services.
   */
  getHealthyServices(): ServiceRecord[] {
    return [...this.services.values()].filter(
      (s) => s.status === 'healthy' || s.status === 'unknown',
    );
  }

  /**
   * Get the DI container instance for a registered service.
   */
  resolve<T>(name: string): T | null {
    const record = this.services.get(name);
    if (!record) return null;

    if (record.containerKey) {
      try {
        const container = getContainer();
        if (container.has(record.containerKey)) {
          return container.resolve<T>(record.containerKey);
        }
      } catch {
        log.warn('Failed to resolve service from DI container', {
          name,
          containerKey: record.containerKey,
        });
      }
    }

    return null;
  }

  /**
   * Record a successful request to a service (for metrics).
   */
  recordRequest(name: string): void {
    const record = this.services.get(name);
    if (record) {
      record.requestCount++;
    }
  }

  /**
   * Record an error for a service (for metrics).
   */
  recordError(name: string): void {
    const record = this.services.get(name);
    if (record) {
      record.errorCount++;
    }
  }

  /**
   * Manually trigger a health check for a service.
   */
  async checkHealth(name: string): Promise<HealthStatus> {
    const record = this.services.get(name);
    if (!record) return 'unknown';

    if (!record.healthCheck) {
      record.status = 'healthy';
      return 'healthy';
    }

    const previousStatus = record.status;

    try {
      const healthy = await record.healthCheck();
      record.lastHealthCheck = new Date().toISOString();

      if (healthy) {
        record.status = 'healthy';
        record.healthyStreakCount++;
        record.failedStreakCount = 0;
      } else {
        record.failedStreakCount++;
        record.healthyStreakCount = 0;

        if (record.failedStreakCount >= this.failureThreshold) {
          record.status = 'unhealthy';
        } else {
          record.status = 'degraded';
        }
      }
    } catch (err) {
      record.lastHealthCheck = new Date().toISOString();
      record.failedStreakCount++;
      record.healthyStreakCount = 0;

      if (record.failedStreakCount >= this.failureThreshold) {
        record.status = 'unhealthy';
      } else {
        record.status = 'degraded';
      }

      log.warn('Health check failed', {
        name,
        error: err instanceof Error ? err.message : String(err),
        failedStreak: record.failedStreakCount,
      });
    }

    // Emit status change event
    if (previousStatus !== record.status) {
      const event: ServiceStatusEvent = {
        timestamp: new Date().toISOString(),
        serviceName: name,
        previousStatus,
        currentStatus: record.status,
      };
      getEventBus().emitSync('service.status.changed', event);

      log.info('Service status changed', {
        name,
        from: previousStatus,
        to: record.status,
      });
    }

    return record.status;
  }

  /**
   * Start periodic health checks for a service.
   */
  startHealthCheck(name: string): void {
    this.stopHealthCheck(name);

    const record = this.services.get(name);
    if (!record || !record.healthCheck) return;

    const interval = record.healthCheckIntervalMs ?? this.defaultInterval;

    // Run immediately
    void this.checkHealth(name);

    // Then periodic
    const timer = setInterval(() => {
      void this.checkHealth(name);
    }, interval);

    this.healthTimers.set(name, timer);
  }

  /**
   * Stop health checks for a service.
   */
  stopHealthCheck(name: string): void {
    const timer = this.healthTimers.get(name);
    if (timer) {
      clearInterval(timer);
      this.healthTimers.delete(name);
    }
  }

  /**
   * Get the full service catalog.
   */
  catalog(): ServiceRecord[] {
    return [...this.services.values()];
  }

  /**
   * Get dependency graph for all services.
   */
  dependencyGraph(): Record<string, string[]> {
    const graph: Record<string, string[]> = {};
    for (const [name, record] of this.services) {
      graph[name] = record.dependencies ?? [];
    }
    return graph;
  }

  /**
   * Check if all dependencies of a service are healthy.
   */
  areDependenciesHealthy(name: string): boolean {
    const record = this.services.get(name);
    if (!record || !record.dependencies) return true;

    for (const dep of record.dependencies) {
      const depRecord = this.services.get(dep);
      if (!depRecord || depRecord.status === 'unhealthy') return false;
    }
    return true;
  }

  /**
   * Get diagnostics for all services.
   */
  diagnostics(): {
    totalServices: number;
    healthy: number;
    degraded: number;
    unhealthy: number;
    unknown: number;
    services: Array<{
      name: string;
      version: string;
      status: HealthStatus;
      requestCount: number;
      errorCount: number;
    }>;
  } {
    const all = [...this.services.values()];

    return {
      totalServices: all.length,
      healthy: all.filter((s) => s.status === 'healthy').length,
      degraded: all.filter((s) => s.status === 'degraded').length,
      unhealthy: all.filter((s) => s.status === 'unhealthy').length,
      unknown: all.filter((s) => s.status === 'unknown').length,
      services: all.map((s) => ({
        name: s.name,
        version: s.version,
        status: s.status,
        requestCount: s.requestCount,
        errorCount: s.errorCount,
      })),
    };
  }

  /**
   * Stop all health checks and clear the registry.
   */
  reset(): void {
    for (const name of this.healthTimers.keys()) {
      this.stopHealthCheck(name);
    }
    this.services.clear();
    log.debug('Service registry reset');
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: ServiceRegistry | null = null;

export function getServiceRegistry(options?: ServiceRegistryOptions): ServiceRegistry {
  if (!_instance) {
    _instance = new ServiceRegistry(options);
  }
  return _instance;
}

export function resetServiceRegistry(): void {
  if (_instance) {
    _instance.reset();
    _instance = null;
  }
}
