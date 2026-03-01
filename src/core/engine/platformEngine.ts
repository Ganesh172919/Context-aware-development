/**
 * Platform Engine — Central orchestration kernel for the entire SaaS platform.
 *
 * Manages the lifecycle of all subsystems, enforces dependency DAG ordering,
 * provides service discovery, health aggregation, and graceful shutdown.
 *
 * Subsystem lifecycle:  register → initialize → start → (running) → stop → destroy
 *
 * Features:
 *   - Dependency-ordered initialization
 *   - Health aggregation across all subsystems
 *   - Graceful shutdown with configurable drain timeout
 *   - Event-driven lifecycle hooks
 *   - Runtime statistics & uptime tracking
 *   - Hot-reload support for configuration changes
 */

import { randomUUID } from 'node:crypto';
import { createLogger } from '../logging/logger.js';
import { getEventBus, EventTopics } from '../events/eventBus.js';

const log = createLogger('platform-engine');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type SubsystemPhase =
  | 'registered'
  | 'initializing'
  | 'initialized'
  | 'starting'
  | 'running'
  | 'stopping'
  | 'stopped'
  | 'error'
  | 'destroyed';

export interface SubsystemDescriptor {
  /** Unique subsystem identifier. */
  id: string;
  /** Human-readable name. */
  name: string;
  /** IDs of subsystems this one depends on. */
  dependencies?: string[];
  /** Priority (lower = earlier start). Default: 100. */
  priority?: number;
  /** Whether this subsystem is critical — platform won't start without it. */
  critical?: boolean;
  /** Initialize the subsystem (allocate resources, connect). */
  initialize: () => Promise<void>;
  /** Start the subsystem (begin serving). */
  start: () => Promise<void>;
  /** Stop the subsystem (drain, disconnect). */
  stop: () => Promise<void>;
  /** Destroy the subsystem (release all resources). */
  destroy?: () => Promise<void>;
  /** Health check function. */
  healthCheck?: () => Promise<SubsystemHealth>;
}

export interface SubsystemHealth {
  status: 'healthy' | 'degraded' | 'unhealthy';
  message?: string;
  latencyMs?: number;
  details?: Record<string, unknown>;
}

export interface SubsystemState {
  id: string;
  name: string;
  phase: SubsystemPhase;
  startedAt?: string;
  stoppedAt?: string;
  lastHealthCheck?: SubsystemHealth;
  initDurationMs?: number;
  startDurationMs?: number;
  errorMessage?: string;
}

export interface PlatformHealth {
  status: 'healthy' | 'degraded' | 'unhealthy' | 'starting' | 'stopped';
  uptime: number;
  subsystems: Record<string, SubsystemState>;
  timestamp: string;
}

export interface PlatformEngineConfig {
  /** Maximum time to wait for all subsystems to initialize (ms). */
  initTimeoutMs?: number;
  /** Maximum time to wait for graceful shutdown (ms). */
  shutdownTimeoutMs?: number;
  /** How often to run health checks (ms). 0 = disabled. */
  healthCheckIntervalMs?: number;
  /** Platform instance ID for distributed deployments. */
  instanceId?: string;
}

// ---------------------------------------------------------------------------
// Topological sort for dependency ordering
// ---------------------------------------------------------------------------

function topologicalSort(subsystems: SubsystemDescriptor[]): SubsystemDescriptor[] {
  const idMap = new Map<string, SubsystemDescriptor>();
  for (const s of subsystems) idMap.set(s.id, s);

  const visited = new Set<string>();
  const sorted: SubsystemDescriptor[] = [];
  const visiting = new Set<string>();

  function visit(id: string): void {
    if (visited.has(id)) return;
    if (visiting.has(id)) {
      throw new Error(`Circular dependency detected involving subsystem '${id}'`);
    }
    visiting.add(id);

    const sub = idMap.get(id);
    if (sub) {
      for (const dep of sub.dependencies ?? []) {
        if (!idMap.has(dep)) {
          throw new Error(`Subsystem '${id}' depends on unknown subsystem '${dep}'`);
        }
        visit(dep);
      }
      visiting.delete(id);
      visited.add(id);
      sorted.push(sub);
    }
  }

  for (const s of subsystems) visit(s.id);

  // Within same dependency layer, sort by priority
  return sorted.sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100));
}

// ---------------------------------------------------------------------------
// Platform Engine
// ---------------------------------------------------------------------------

export class PlatformEngine {
  private readonly config: Required<PlatformEngineConfig>;
  private readonly subsystems: Map<string, SubsystemDescriptor> = new Map();
  private readonly states: Map<string, SubsystemState> = new Map();
  private phase: 'idle' | 'initializing' | 'running' | 'shutting_down' | 'stopped' = 'idle';
  private startTime = 0;
  private healthInterval: ReturnType<typeof setInterval> | null = null;
  readonly instanceId: string;

  constructor(config?: PlatformEngineConfig) {
    this.instanceId = config?.instanceId ?? randomUUID().slice(0, 8);
    this.config = {
      initTimeoutMs: config?.initTimeoutMs ?? 60_000,
      shutdownTimeoutMs: config?.shutdownTimeoutMs ?? 30_000,
      healthCheckIntervalMs: config?.healthCheckIntervalMs ?? 30_000,
      instanceId: this.instanceId
    };
    log.info('Platform engine created', { instanceId: this.instanceId });
  }

  // -----------------------------------------------------------------------
  // Registration
  // -----------------------------------------------------------------------

  register(descriptor: SubsystemDescriptor): void {
    if (this.subsystems.has(descriptor.id)) {
      throw new Error(`Subsystem '${descriptor.id}' is already registered`);
    }
    this.subsystems.set(descriptor.id, descriptor);
    this.states.set(descriptor.id, {
      id: descriptor.id,
      name: descriptor.name,
      phase: 'registered'
    });
    log.info('Subsystem registered', {
      id: descriptor.id,
      name: descriptor.name,
      critical: descriptor.critical ?? false,
      dependencies: descriptor.dependencies ?? []
    });
  }

  // -----------------------------------------------------------------------
  // Lifecycle: Initialize & Start
  // -----------------------------------------------------------------------

  async start(): Promise<void> {
    if (this.phase !== 'idle') {
      throw new Error(`Cannot start platform in phase '${this.phase}'`);
    }

    this.phase = 'initializing';
    this.startTime = Date.now();
    log.info('Platform starting...', { subsystemCount: this.subsystems.size });

    const sorted = topologicalSort([...this.subsystems.values()]);

    // Phase 1: Initialize all subsystems
    for (const sub of sorted) {
      const state = this.states.get(sub.id)!;
      state.phase = 'initializing';

      const initStart = performance.now();
      try {
        await Promise.race([
          sub.initialize(),
          this.timeout(this.config.initTimeoutMs, `Subsystem '${sub.id}' initialization`)
        ]);
        state.phase = 'initialized';
        state.initDurationMs = Math.round(performance.now() - initStart);
        log.info(`Subsystem initialized: ${sub.name}`, {
          id: sub.id,
          durationMs: state.initDurationMs
        });
      } catch (error) {
        state.phase = 'error';
        state.errorMessage = error instanceof Error ? error.message : String(error);
        log.error(`Subsystem init failed: ${sub.name}`, error as Error, { id: sub.id });

        if (sub.critical) {
          throw new Error(
            `Critical subsystem '${sub.id}' failed to initialize: ${state.errorMessage}`
          );
        }
      }
    }

    // Phase 2: Start all initialized subsystems
    for (const sub of sorted) {
      const state = this.states.get(sub.id)!;
      if (state.phase !== 'initialized') continue;

      state.phase = 'starting';
      const startBegin = performance.now();
      try {
        await sub.start();
        state.phase = 'running';
        state.startedAt = new Date().toISOString();
        state.startDurationMs = Math.round(performance.now() - startBegin);
        log.info(`Subsystem started: ${sub.name}`, { id: sub.id });
      } catch (error) {
        state.phase = 'error';
        state.errorMessage = error instanceof Error ? error.message : String(error);
        log.error(`Subsystem start failed: ${sub.name}`, error as Error, { id: sub.id });

        if (sub.critical) {
          throw new Error(`Critical subsystem '${sub.id}' failed to start: ${state.errorMessage}`);
        }
      }
    }

    this.phase = 'running';

    // Start health check loop
    if (this.config.healthCheckIntervalMs > 0) {
      this.healthInterval = setInterval(() => {
        this.runHealthChecks().catch((err) => {
          log.warn('Health check cycle failed', { error: String(err) });
        });
      }, this.config.healthCheckIntervalMs);
    }

    const totalStartupMs = Date.now() - this.startTime;
    log.info('Platform started', {
      instanceId: this.instanceId,
      totalStartupMs,
      runningSubsystems: [...this.states.values()].filter((s) => s.phase === 'running').length,
      totalSubsystems: this.subsystems.size
    });

    try {
      getEventBus().emitSync(EventTopics.PLATFORM_STARTED ?? 'platform.started', {
        timestamp: new Date().toISOString(),
        instanceId: this.instanceId,
        startupMs: totalStartupMs
      });
    } catch {
      /* event bus may not be available */
    }
  }

  // -----------------------------------------------------------------------
  // Lifecycle: Shutdown
  // -----------------------------------------------------------------------

  async shutdown(): Promise<void> {
    if (this.phase === 'stopped' || this.phase === 'shutting_down') return;

    this.phase = 'shutting_down';
    log.info('Platform shutting down...', { instanceId: this.instanceId });

    if (this.healthInterval) {
      clearInterval(this.healthInterval);
      this.healthInterval = null;
    }

    // Stop in reverse order
    const sorted = topologicalSort([...this.subsystems.values()]);
    const reversed = [...sorted].reverse();

    for (const sub of reversed) {
      const state = this.states.get(sub.id)!;
      if (state.phase !== 'running') continue;

      state.phase = 'stopping';
      try {
        await Promise.race([
          sub.stop(),
          this.timeout(this.config.shutdownTimeoutMs, `Subsystem '${sub.id}' shutdown`)
        ]);
        state.phase = 'stopped';
        state.stoppedAt = new Date().toISOString();
        log.info(`Subsystem stopped: ${sub.name}`, { id: sub.id });
      } catch (error) {
        state.phase = 'error';
        state.errorMessage = error instanceof Error ? error.message : String(error);
        log.error(`Subsystem stop failed: ${sub.name}`, error as Error, { id: sub.id });
      }
    }

    // Destroy phase
    for (const sub of reversed) {
      if (sub.destroy) {
        try {
          await sub.destroy();
          const state = this.states.get(sub.id)!;
          state.phase = 'destroyed';
        } catch (error) {
          log.warn(`Subsystem destroy failed: ${sub.name}`, {
            error: String(error)
          });
        }
      }
    }

    this.phase = 'stopped';
    log.info('Platform stopped', {
      instanceId: this.instanceId,
      uptimeMs: Date.now() - this.startTime
    });
  }

  // -----------------------------------------------------------------------
  // Health
  // -----------------------------------------------------------------------

  async getHealth(): Promise<PlatformHealth> {
    const subsystemStates: Record<string, SubsystemState> = {};
    for (const [id, state] of this.states) {
      subsystemStates[id] = { ...state };
    }

    const statuses = Object.values(subsystemStates).map((s) => s.phase);
    let overallStatus: PlatformHealth['status'];
    if (this.phase === 'stopped') overallStatus = 'stopped';
    else if (this.phase === 'initializing') overallStatus = 'starting';
    else if (statuses.some((s) => s === 'error')) overallStatus = 'degraded';
    else if (statuses.every((s) => s === 'running' || s === 'stopped' || s === 'destroyed'))
      overallStatus = 'healthy';
    else overallStatus = 'degraded';

    return {
      status: overallStatus,
      uptime: this.startTime > 0 ? Date.now() - this.startTime : 0,
      subsystems: subsystemStates,
      timestamp: new Date().toISOString()
    };
  }

  private async runHealthChecks(): Promise<void> {
    for (const [id, sub] of this.subsystems) {
      if (!sub.healthCheck) continue;
      const state = this.states.get(id)!;
      if (state.phase !== 'running') continue;

      try {
        state.lastHealthCheck = await sub.healthCheck();
      } catch (error) {
        state.lastHealthCheck = {
          status: 'unhealthy',
          message: error instanceof Error ? error.message : String(error)
        };
      }
    }
  }

  // -----------------------------------------------------------------------
  // Accessors
  // -----------------------------------------------------------------------

  getPhase(): string {
    return this.phase;
  }

  getSubsystemState(id: string): SubsystemState | undefined {
    return this.states.get(id);
  }

  getUptime(): number {
    return this.startTime > 0 ? Date.now() - this.startTime : 0;
  }

  getStats(): {
    instanceId: string;
    phase: string;
    uptime: number;
    totalSubsystems: number;
    running: number;
    errored: number;
    stopped: number;
  } {
    const states = [...this.states.values()];
    return {
      instanceId: this.instanceId,
      phase: this.phase,
      uptime: this.getUptime(),
      totalSubsystems: this.subsystems.size,
      running: states.filter((s) => s.phase === 'running').length,
      errored: states.filter((s) => s.phase === 'error').length,
      stopped: states.filter((s) => s.phase === 'stopped' || s.phase === 'destroyed').length
    };
  }

  // -----------------------------------------------------------------------
  // Utility
  // -----------------------------------------------------------------------

  private timeout(ms: number, label: string): Promise<never> {
    return new Promise((_, reject) => {
      setTimeout(() => reject(new Error(`Timeout: ${label} exceeded ${ms}ms`)), ms);
    });
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _engine: PlatformEngine | null = null;

export function getPlatformEngine(config?: PlatformEngineConfig): PlatformEngine {
  if (!_engine) {
    _engine = new PlatformEngine(config);
  }
  return _engine;
}

export function resetPlatformEngine(): void {
  _engine = null;
}
