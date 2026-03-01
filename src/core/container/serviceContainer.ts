/**
 * Service Container — Enterprise-grade IoC/DI container with lifecycle management.
 *
 * Supports:
 *   - Singleton, transient, and scoped lifetimes
 *   - Constructor injection with auto-resolution
 *   - Named bindings and tagging
 *   - Middleware interceptors
 *   - Lazy initialization
 *   - Circular dependency detection
 *   - Health checks per service
 *   - Graceful shutdown ordering
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ServiceLifetime = 'singleton' | 'transient' | 'scoped';

export interface ServiceDescriptor<T = unknown> {
  id: string;
  factory: (container: ServiceContainer) => T | Promise<T>;
  lifetime: ServiceLifetime;
  tags: string[];
  dependencies: string[];
  healthCheck?: () => Promise<boolean>;
  shutdownOrder: number;
  onShutdown?: (instance: T) => Promise<void>;
  lazy: boolean;
  metadata: Record<string, unknown>;
}

export interface ServiceRegistration<T = unknown> {
  id: string;
  factory: (container: ServiceContainer) => T | Promise<T>;
  lifetime?: ServiceLifetime;
  tags?: string[];
  dependencies?: string[];
  healthCheck?: () => Promise<boolean>;
  shutdownOrder?: number;
  onShutdown?: (instance: T) => Promise<void>;
  lazy?: boolean;
  metadata?: Record<string, unknown>;
}

export interface ServiceHealth {
  id: string;
  healthy: boolean;
  latencyMs: number;
  error?: string;
  checkedAt: string;
}

export interface ContainerSnapshot {
  totalRegistered: number;
  totalInstantiated: number;
  services: Array<{
    id: string;
    lifetime: ServiceLifetime;
    tags: string[];
    instantiated: boolean;
    dependencyCount: number;
  }>;
}

export type ServiceInterceptor = (
  serviceId: string,
  instance: unknown,
  container: ServiceContainer,
) => unknown;

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export class ServiceNotFoundError extends Error {
  constructor(public readonly serviceId: string) {
    super(`Service "${serviceId}" not registered in the container`);
    this.name = 'ServiceNotFoundError';
  }
}

export class CircularDependencyError extends Error {
  constructor(public readonly chain: string[]) {
    super(`Circular dependency detected: ${chain.join(' → ')}`);
    this.name = 'CircularDependencyError';
  }
}

export class ServiceResolutionError extends Error {
  constructor(
    public readonly serviceId: string,
    public readonly cause: Error,
  ) {
    super(`Failed to resolve service "${serviceId}": ${cause.message}`);
    this.name = 'ServiceResolutionError';
  }
}

// ---------------------------------------------------------------------------
// Service Container
// ---------------------------------------------------------------------------

export class ServiceContainer {
  private readonly descriptors = new Map<string, ServiceDescriptor>();
  private readonly singletons = new Map<string, unknown>();
  private readonly interceptors: ServiceInterceptor[] = [];
  private readonly scopedInstances = new Map<string, Map<string, unknown>>();
  private currentScopeId: string | null = null;
  private resolving = new Set<string>();
  private shutdownInProgress = false;

  // -------------------------------------------------------------------------
  // Registration
  // -------------------------------------------------------------------------

  register<T>(registration: ServiceRegistration<T>): this {
    const descriptor: ServiceDescriptor<T> = {
      id: registration.id,
      factory: registration.factory,
      lifetime: registration.lifetime ?? 'singleton',
      tags: registration.tags ?? [],
      dependencies: registration.dependencies ?? [],
      shutdownOrder: registration.shutdownOrder ?? 100,
      lazy: registration.lazy ?? true,
      metadata: registration.metadata ?? {},
      ...(registration.healthCheck ? { healthCheck: registration.healthCheck } : {}),
      ...(registration.onShutdown
        ? { onShutdown: registration.onShutdown as (instance: unknown) => Promise<void> }
        : {}),
    };
    this.descriptors.set(
      descriptor.id,
      descriptor as ServiceDescriptor<unknown>,
    );
    return this;
  }

  registerValue<T>(id: string, value: T): this {
    this.descriptors.set(id, {
      id,
      factory: () => value,
      lifetime: 'singleton',
      tags: [],
      dependencies: [],
      shutdownOrder: 999,
      lazy: false,
      metadata: {},
    });
    this.singletons.set(id, value);
    return this;
  }

  addInterceptor(interceptor: ServiceInterceptor): this {
    this.interceptors.push(interceptor);
    return this;
  }

  // -------------------------------------------------------------------------
  // Resolution
  // -------------------------------------------------------------------------

  async resolve<T>(id: string): Promise<T> {
    if (this.shutdownInProgress) {
      throw new Error('Container is shutting down — cannot resolve services');
    }

    const descriptor = this.descriptors.get(id);
    if (!descriptor) {
      throw new ServiceNotFoundError(id);
    }

    // Circular dependency detection
    if (this.resolving.has(id)) {
      throw new CircularDependencyError([...this.resolving, id]);
    }

    // Return cached singletons
    if (descriptor.lifetime === 'singleton' && this.singletons.has(id)) {
      return this.singletons.get(id) as T;
    }

    // Return scoped instances
    if (
      descriptor.lifetime === 'scoped' &&
      this.currentScopeId &&
      this.scopedInstances.get(this.currentScopeId)?.has(id)
    ) {
      return this.scopedInstances.get(this.currentScopeId)!.get(id) as T;
    }

    // Resolve dependencies first
    this.resolving.add(id);
    try {
      for (const depId of descriptor.dependencies) {
        if (!this.singletons.has(depId)) {
          await this.resolve(depId);
        }
      }

      let instance = (await descriptor.factory(this)) as unknown;

      // Apply interceptors
      for (const interceptor of this.interceptors) {
        const result = interceptor(id, instance, this);
        if (result !== undefined) {
          instance = result;
        }
      }

      // Cache based on lifetime
      if (descriptor.lifetime === 'singleton') {
        this.singletons.set(id, instance);
      } else if (descriptor.lifetime === 'scoped' && this.currentScopeId) {
        if (!this.scopedInstances.has(this.currentScopeId)) {
          this.scopedInstances.set(this.currentScopeId, new Map());
        }
        this.scopedInstances.get(this.currentScopeId)!.set(id, instance);
      }

      return instance as T;
    } catch (err) {
      if (
        err instanceof ServiceNotFoundError ||
        err instanceof CircularDependencyError
      ) {
        throw err;
      }
      throw new ServiceResolutionError(id, err as Error);
    } finally {
      this.resolving.delete(id);
    }
  }

  resolveSync<T>(id: string): T {
    if (!this.singletons.has(id)) {
      throw new ServiceNotFoundError(
        id + ' (sync resolution requires pre-initialized singleton)',
      );
    }
    return this.singletons.get(id) as T;
  }

  // -------------------------------------------------------------------------
  // Scoped resolution
  // -------------------------------------------------------------------------

  async runInScope<R>(
    scopeId: string,
    fn: (container: ServiceContainer) => Promise<R>,
  ): Promise<R> {
    const prevScope = this.currentScopeId;
    this.currentScopeId = scopeId;
    try {
      return await fn(this);
    } finally {
      // Cleanup scoped instances
      const scoped = this.scopedInstances.get(scopeId);
      if (scoped) {
        for (const [sId, instance] of scoped) {
          const desc = this.descriptors.get(sId);
          if (desc?.onShutdown) {
            try {
              await desc.onShutdown(instance);
            } catch {
              /* scope cleanup best-effort */
            }
          }
        }
        this.scopedInstances.delete(scopeId);
      }
      this.currentScopeId = prevScope;
    }
  }

  // -------------------------------------------------------------------------
  // Querying
  // -------------------------------------------------------------------------

  has(id: string): boolean {
    return this.descriptors.has(id);
  }

  getByTag(tag: string): string[] {
    const ids: string[] = [];
    for (const [id, desc] of this.descriptors) {
      if (desc.tags.includes(tag)) {
        ids.push(id);
      }
    }
    return ids;
  }

  async resolveByTag<T>(tag: string): Promise<T[]> {
    const ids = this.getByTag(tag);
    const results: T[] = [];
    for (const id of ids) {
      results.push(await this.resolve<T>(id));
    }
    return results;
  }

  getDescriptor(id: string): ServiceDescriptor | undefined {
    return this.descriptors.get(id);
  }

  // -------------------------------------------------------------------------
  // Health
  // -------------------------------------------------------------------------

  async healthCheck(): Promise<ServiceHealth[]> {
    const results: ServiceHealth[] = [];
    for (const [id, desc] of this.descriptors) {
      if (!desc.healthCheck) continue;
      const start = Date.now();
      let healthy = false;
      let error: string | undefined;
      try {
        healthy = await desc.healthCheck();
      } catch (err) {
        error = (err as Error).message;
      }
      const health: ServiceHealth = {
        id,
        healthy,
        latencyMs: Date.now() - start,
        checkedAt: new Date().toISOString(),
      };
      if (error) health.error = error;
      results.push(health);
    }
    return results;
  }

  // -------------------------------------------------------------------------
  // Initialization & Shutdown
  // -------------------------------------------------------------------------

  async initializeEager(): Promise<void> {
    for (const [id, desc] of this.descriptors) {
      if (!desc.lazy && !this.singletons.has(id)) {
        await this.resolve(id);
      }
    }
  }

  async shutdown(): Promise<void> {
    this.shutdownInProgress = true;

    // Sort by shutdownOrder ascending (lowest first)
    const entries = [...this.singletons.entries()]
      .map(([id, instance]) => ({
        id,
        instance,
        order: this.descriptors.get(id)?.shutdownOrder ?? 100,
      }))
      .sort((a, b) => a.order - b.order);

    for (const entry of entries) {
      const desc = this.descriptors.get(entry.id);
      if (desc?.onShutdown) {
        try {
          await desc.onShutdown(entry.instance);
        } catch {
          /* best-effort shutdown */
        }
      }
    }

    this.singletons.clear();
    this.scopedInstances.clear();
    this.shutdownInProgress = false;
  }

  // -------------------------------------------------------------------------
  // Snapshot
  // -------------------------------------------------------------------------

  snapshot(): ContainerSnapshot {
    const services: ContainerSnapshot['services'] = [];
    for (const [id, desc] of this.descriptors) {
      services.push({
        id,
        lifetime: desc.lifetime,
        tags: desc.tags,
        instantiated: this.singletons.has(id),
        dependencyCount: desc.dependencies.length,
      });
    }
    return {
      totalRegistered: this.descriptors.size,
      totalInstantiated: this.singletons.size,
      services,
    };
  }
}

// ---------------------------------------------------------------------------
// Global container singleton
// ---------------------------------------------------------------------------

let globalContainer: ServiceContainer | null = null;

export function getServiceContainer(): ServiceContainer {
  if (!globalContainer) {
    globalContainer = new ServiceContainer();
  }
  return globalContainer;
}

export function resetServiceContainer(): void {
  globalContainer = null;
}
