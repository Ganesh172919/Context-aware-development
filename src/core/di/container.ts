/**
 * Dependency Injection Container
 *
 * Lightweight, type-safe DI container for managing singleton services.
 * Replaces the manual `get*()` singleton pattern used throughout the codebase
 * with a centralized, testable service registry.
 *
 * Features:
 *   - Type-safe service registration and resolution
 *   - Lazy initialization (factory functions called on first resolve)
 *   - Lifecycle management (dispose all services on shutdown)
 *   - Service override for testing
 *   - Circular dependency detection
 *
 * Usage:
 *   const container = getContainer();
 *   container.register('metricsCollector', () => new MetricsCollector());
 *   const metrics = container.resolve<MetricsCollector>('metricsCollector');
 */

import { createLogger } from '../logging/logger.js';

const log = createLogger('di-container');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Factory function that creates a service instance. */
export type ServiceFactory<T = unknown> = () => T | Promise<T>;

/** Disposer function called during container shutdown. */
export type ServiceDisposer = () => void | Promise<void>;

/** Service registration entry. */
interface ServiceEntry<T = unknown> {
  factory: ServiceFactory<T>;
  instance: T | null;
  disposer?: ServiceDisposer;
  initialized: boolean;
  resolving: boolean; // For circular dependency detection
  tags: string[];
}

// ---------------------------------------------------------------------------
// Well-known service keys
// ---------------------------------------------------------------------------

export const ServiceKeys = {
  EVENT_BUS: 'eventBus',
  METRICS_COLLECTOR: 'metricsCollector',
  TRACER: 'tracer',
  HEALTH_CHECKER: 'healthChecker',
  SCHEDULER: 'scheduler',
  ALERT_ENGINE: 'alertEngine',
  SESSION_MANAGER: 'sessionManager',
  USAGE_METER: 'usageMeter',
  AUDIT_LOGGER: 'auditLogger',
  SECRETS_MANAGER: 'secretsManager',
  FEATURE_FLAGS: 'featureFlags',
  CACHE_MANAGER: 'cacheManager',
  DB_POOL: 'dbPool',
  STORAGE_PROVIDER: 'storageProvider',
  RATE_LIMITER: 'rateLimiter',
  API_KEY_MANAGER: 'apiKeyManager',
  RBAC: 'rbac',
  SUBSCRIPTION_MANAGER: 'subscriptionManager',
  TOKEN_TRACKER: 'tokenTracker',
  STRIPE_ADAPTER: 'stripeAdapter',
} as const;

// ---------------------------------------------------------------------------
// Container implementation
// ---------------------------------------------------------------------------

export class DIContainer {
  private services = new Map<string, ServiceEntry>();
  private shutdownOrder: string[] = [];

  /**
   * Register a service factory.
   *
   * @param key   Unique service identifier
   * @param factory  Factory function that creates the service
   * @param options  Optional disposer and tags
   */
  register<T>(
    key: string,
    factory: ServiceFactory<T>,
    options?: { disposer?: ServiceDisposer; tags?: string[] },
  ): this {
    if (this.services.has(key)) {
      log.warn('Service already registered, overriding', { key });
    }

    this.services.set(key, {
      factory: factory as ServiceFactory,
      instance: null,
      initialized: false,
      resolving: false,
      tags: options?.tags ?? [],
      ...(options?.disposer ? { disposer: options.disposer } : {}),
    });

    // Track registration order for shutdown (LIFO)
    this.shutdownOrder = this.shutdownOrder.filter((k) => k !== key);
    this.shutdownOrder.push(key);

    log.debug('Service registered', { key, tags: options?.tags });
    return this;
  }

  /**
   * Register an already-created instance (no factory needed).
   */
  registerInstance<T>(
    key: string,
    instance: T,
    options?: { disposer?: ServiceDisposer; tags?: string[] },
  ): this {
    this.services.set(key, {
      factory: () => instance,
      instance,
      initialized: true,
      resolving: false,
      tags: options?.tags ?? [],
      ...(options?.disposer ? { disposer: options.disposer } : {}),
    });

    this.shutdownOrder = this.shutdownOrder.filter((k) => k !== key);
    this.shutdownOrder.push(key);

    log.debug('Service instance registered', { key });
    return this;
  }

  /**
   * Resolve a service by key. Lazy-initializes on first call.
   *
   * @throws Error if service is not registered or circular dependency detected
   */
  resolve<T>(key: string): T {
    const entry = this.services.get(key);
    if (!entry) {
      throw new Error(`Service not registered: ${key}`);
    }

    if (entry.resolving) {
      throw new Error(`Circular dependency detected while resolving: ${key}`);
    }

    if (!entry.initialized) {
      entry.resolving = true;
      try {
        const result = entry.factory();
        if (result instanceof Promise) {
          throw new Error(
            `Service "${key}" has an async factory. Use resolveAsync() instead.`,
          );
        }
        entry.instance = result;
        entry.initialized = true;
        log.debug('Service resolved (lazy init)', { key });
      } finally {
        entry.resolving = false;
      }
    }

    return entry.instance as T;
  }

  /**
   * Resolve a service that requires async initialization.
   */
  async resolveAsync<T>(key: string): Promise<T> {
    const entry = this.services.get(key);
    if (!entry) {
      throw new Error(`Service not registered: ${key}`);
    }

    if (entry.resolving) {
      throw new Error(`Circular dependency detected while resolving: ${key}`);
    }

    if (!entry.initialized) {
      entry.resolving = true;
      try {
        entry.instance = await entry.factory();
        entry.initialized = true;
        log.debug('Service resolved async (lazy init)', { key });
      } finally {
        entry.resolving = false;
      }
    }

    return entry.instance as T;
  }

  /**
   * Check if a service is registered.
   */
  has(key: string): boolean {
    return this.services.has(key);
  }

  /**
   * Check if a service has been initialized (resolved at least once).
   */
  isInitialized(key: string): boolean {
    return this.services.get(key)?.initialized ?? false;
  }

  /**
   * Get all registered service keys.
   */
  keys(): string[] {
    return [...this.services.keys()];
  }

  /**
   * Get all services matching a tag.
   */
  getByTag(tag: string): string[] {
    const result: string[] = [];
    for (const [key, entry] of this.services) {
      if (entry.tags.includes(tag)) {
        result.push(key);
      }
    }
    return result;
  }

  /**
   * Override a service (useful for testing). Replaces the factory and resets
   * the initialized state.
   */
  override<T>(key: string, factory: ServiceFactory<T>): this {
    const existing = this.services.get(key);
    if (!existing) {
      throw new Error(`Cannot override unregistered service: ${key}`);
    }

    existing.factory = factory as ServiceFactory;
    existing.instance = null;
    existing.initialized = false;
    existing.resolving = false;

    log.debug('Service overridden', { key });
    return this;
  }

  /**
   * Dispose all services in reverse registration order.
   */
  async dispose(): Promise<void> {
    log.info('Disposing container services', { count: this.shutdownOrder.length });

    // Reverse order (LIFO) for clean shutdown
    const reversed = [...this.shutdownOrder].reverse();

    for (const key of reversed) {
      const entry = this.services.get(key);
      if (!entry?.initialized || !entry.disposer) continue;

      try {
        await entry.disposer();
        log.debug('Service disposed', { key });
      } catch (err) {
        log.error('Service disposal error', {
          key,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    this.services.clear();
    this.shutdownOrder = [];
    log.info('Container disposed');
  }

  /**
   * Reset the container (for testing).
   */
  reset(): void {
    this.services.clear();
    this.shutdownOrder = [];
  }

  /**
   * Get diagnostic information about the container.
   */
  diagnostics(): {
    total: number;
    initialized: number;
    pending: number;
    services: { key: string; initialized: boolean; tags: string[] }[];
  } {
    const services = [...this.services.entries()].map(([key, entry]) => ({
      key,
      initialized: entry.initialized,
      tags: entry.tags,
    }));

    return {
      total: services.length,
      initialized: services.filter((s) => s.initialized).length,
      pending: services.filter((s) => !s.initialized).length,
      services,
    };
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: DIContainer | null = null;

export function getContainer(): DIContainer {
  if (!_instance) {
    _instance = new DIContainer();
  }
  return _instance;
}

export function resetContainer(): void {
  _instance?.reset();
  _instance = null;
}
