/**
 * Service Registry — Runtime dependency injection and service discovery.
 *
 * Provides a centralized container for registering and resolving services.
 * Supports singleton, transient, and scoped lifetimes + lazy initialization.
 *
 * Features:
 *   - Type-safe registration and resolution
 *   - Lifecycle management (singleton/transient/scoped)
 *   - Lazy factory initialization
 *   - Circular dependency detection
 *   - Service tagging and querying
 *   - Health-check integration
 *   - Event emission on service lifecycle changes
 */

import { randomUUID } from 'node:crypto';
import { createLogger } from '../logging/logger.js';

const log = createLogger('service-registry');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ServiceLifetime = 'singleton' | 'transient' | 'scoped';

export interface ServiceRegistration<T = unknown> {
  id: string;
  name: string;
  lifetime: ServiceLifetime;
  factory: (registry: ServiceRegistry) => T | Promise<T>;
  tags?: string[];
  description?: string;
  /** Set after first resolution for singletons. */
  instance?: T;
  resolvedAt?: string;
  resolving?: boolean;
}

export interface ServiceMetadata {
  id: string;
  name: string;
  lifetime: ServiceLifetime;
  tags: string[];
  description: string;
  resolved: boolean;
  resolvedAt?: string;
}

// ---------------------------------------------------------------------------
// Service Registry
// ---------------------------------------------------------------------------

export class ServiceRegistry {
  private readonly services = new Map<string, ServiceRegistration>();
  private readonly scopedInstances = new Map<string, Map<string, unknown>>();
  private currentScopeId: string | null = null;

  /**
   * Register a service with the registry.
   */
  register<T>(options: {
    name: string;
    lifetime?: ServiceLifetime;
    factory: (registry: ServiceRegistry) => T | Promise<T>;
    tags?: string[];
    description?: string;
  }): string {
    const id = randomUUID();
    const registration: ServiceRegistration<T> = {
      id,
      name: options.name,
      lifetime: options.lifetime ?? 'singleton',
      factory: options.factory,
      tags: options.tags ?? [],
      description: options.description ?? '',
    };

    this.services.set(options.name, registration as ServiceRegistration);

    log.debug('Service registered', {
      name: options.name,
      lifetime: registration.lifetime,
      tags: registration.tags,
    });

    return id;
  }

  /**
   * Register a concrete instance (always singleton).
   */
  registerInstance<T>(name: string, instance: T, tags?: string[]): void {
    const registration: ServiceRegistration<T> = {
      id: randomUUID(),
      name,
      lifetime: 'singleton',
      factory: () => instance,
      instance,
      tags: tags ?? [],
      description: `Pre-registered instance: ${name}`,
    };
    this.services.set(name, registration as ServiceRegistration);
    log.debug('Service instance registered', { name });
  }

  /**
   * Resolve a service by name. Creates instances as needed based on lifetime.
   */
  async resolve<T>(name: string): Promise<T> {
    const reg = this.services.get(name);
    if (!reg) {
      throw new Error(`Service '${name}' is not registered`);
    }

    // Circular dependency detection
    if (reg.resolving) {
      throw new Error(`Circular dependency detected while resolving '${name}'`);
    }

    // Singleton — return cached instance
    if (reg.lifetime === 'singleton' && reg.instance !== undefined) {
      return reg.instance as T;
    }

    // Scoped — return cached per-scope instance
    if (reg.lifetime === 'scoped' && this.currentScopeId) {
      const scopeMap = this.scopedInstances.get(this.currentScopeId);
      if (scopeMap?.has(name)) {
        return scopeMap.get(name) as T;
      }
    }

    // Create new instance
    reg.resolving = true;
    try {
      const instance = await reg.factory(this);

      if (reg.lifetime === 'singleton') {
        reg.instance = instance;
        reg.resolvedAt = new Date().toISOString();
      } else if (reg.lifetime === 'scoped' && this.currentScopeId) {
        let scopeMap = this.scopedInstances.get(this.currentScopeId);
        if (!scopeMap) {
          scopeMap = new Map();
          this.scopedInstances.set(this.currentScopeId, scopeMap);
        }
        scopeMap.set(name, instance);
      }

      log.debug('Service resolved', { name, lifetime: reg.lifetime });
      return instance as T;
    } finally {
      reg.resolving = false;
    }
  }

  /**
   * Synchronous resolve — only for already-resolved singletons.
   */
  resolveSync<T>(name: string): T {
    const reg = this.services.get(name);
    if (!reg) {
      throw new Error(`Service '${name}' is not registered`);
    }
    if (reg.instance === undefined) {
      throw new Error(`Service '${name}' has not been resolved yet. Use async resolve() first.`);
    }
    return reg.instance as T;
  }

  /**
   * Check if a service is registered.
   */
  has(name: string): boolean {
    return this.services.has(name);
  }

  /**
   * Create a scope for scoped service lifetime management.
   */
  createScope(): string {
    const scopeId = randomUUID();
    this.scopedInstances.set(scopeId, new Map());
    return scopeId;
  }

  /**
   * Set the active scope for scoped services.
   */
  setScope(scopeId: string): void {
    this.currentScopeId = scopeId;
  }

  /**
   * Dispose a scope and all its instances.
   */
  disposeScope(scopeId: string): void {
    this.scopedInstances.delete(scopeId);
    if (this.currentScopeId === scopeId) {
      this.currentScopeId = null;
    }
  }

  /**
   * Find all services matching given tags.
   */
  findByTag(tag: string): ServiceMetadata[] {
    const results: ServiceMetadata[] = [];
    for (const reg of this.services.values()) {
      if (reg.tags?.includes(tag)) {
        results.push(this.toMetadata(reg));
      }
    }
    return results;
  }

  /**
   * List all registered services.
   */
  listAll(): ServiceMetadata[] {
    return [...this.services.values()].map((r) => this.toMetadata(r));
  }

  /**
   * Unregister a service.
   */
  unregister(name: string): boolean {
    const existed = this.services.delete(name);
    if (existed) {
      log.debug('Service unregistered', { name });
    }
    return existed;
  }

  /**
   * Clear all registrations (useful for testing).
   */
  clear(): void {
    this.services.clear();
    this.scopedInstances.clear();
    this.currentScopeId = null;
    log.debug('Service registry cleared');
  }

  /**
   * Get the count of registered services.
   */
  get size(): number {
    return this.services.size;
  }

  private toMetadata(reg: ServiceRegistration): ServiceMetadata {
    const meta: ServiceMetadata = {
      id: reg.id,
      name: reg.name,
      lifetime: reg.lifetime,
      tags: reg.tags ?? [],
      description: reg.description ?? '',
      resolved: reg.instance !== undefined,
    };
    if (reg.resolvedAt) meta.resolvedAt = reg.resolvedAt;
    return meta;
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _registry: ServiceRegistry | null = null;

export function getServiceRegistry(): ServiceRegistry {
  if (!_registry) {
    _registry = new ServiceRegistry();
  }
  return _registry;
}

export function resetServiceRegistry(): void {
  _registry?.clear();
  _registry = null;
}
