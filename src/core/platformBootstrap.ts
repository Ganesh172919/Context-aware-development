/**
 * Platform Bootstrap — Single entry-point that wires all subsystems together.
 *
 * Initializes every layer of the SaaS platform in dependency order:
 *   1. Core engine (config, service registry, platform engine)
 *   2. Event bus
 *   3. Multi-tenancy
 *   4. Feature flags
 *   5. Billing & revenue analytics
 *   6. Notification engine
 *   7. Agent intelligence (planner, memory, prompt optimizer)
 *   8. Workflow automation
 *   9. Growth & recommendation engines
 *  10. Performance benchmark
 *  11. Admin panel
 *  12. Webhook delivery
 *  13. API gateway & rate limiter
 */

import { createLogger } from './logging/logger.js';
import { getEventBus } from './eventBus.js';

const log = createLogger('platform-bootstrap');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface BootstrapResult {
  success: boolean;
  startupTimeMs: number;
  modulesLoaded: string[];
  modulesFailed: string[];
  warnings: string[];
}

export interface ModuleRegistration {
  name: string;
  init: () => Promise<void> | void;
  healthCheck?: () => Promise<boolean>;
  dependencies?: string[];
  optional?: boolean;
}

// ---------------------------------------------------------------------------
// Bootstrap Orchestrator
// ---------------------------------------------------------------------------

export class PlatformBootstrap {
  private readonly modules: ModuleRegistration[] = [];
  private readonly loadedModules = new Set<string>();
  private readonly failedModules = new Set<string>();
  private readonly warnings: string[] = [];
  private started = false;

  constructor() {
    this.registerCoreModules();
  }

  // -----------------------------------------------------------------------
  // Module registration
  // -----------------------------------------------------------------------

  register(module: ModuleRegistration): void {
    if (this.modules.some((m) => m.name === module.name)) {
      log.warn('Module already registered, replacing', { name: module.name });
      const idx = this.modules.findIndex((m) => m.name === module.name);
      if (idx >= 0) this.modules[idx] = module;
    } else {
      this.modules.push(module);
    }
  }

  // -----------------------------------------------------------------------
  // Core module definitions
  // -----------------------------------------------------------------------

  private registerCoreModules(): void {
    this.register({
      name: 'event-bus',
      init: async () => { getEventBus(); },
    });

    this.register({
      name: 'feature-flags',
      dependencies: ['event-bus'],
      init: async () => {
        const { getFeatureFlagEngine } = await import('../core/featureFlags/featureFlagEngine.js');
        getFeatureFlagEngine();
      },
    });

    this.register({
      name: 'tenant-isolation',
      dependencies: ['event-bus'],
      init: async () => {
        const { getTenantEngine } = await import('../core/tenant/tenantIsolation.js');
        getTenantEngine();
      },
    });

    this.register({
      name: 'revenue-analytics',
      dependencies: ['event-bus'],
      init: async () => {
        const { getRevenueAnalyticsEngine } = await import('../billing/revenueAnalyticsEngine.js');
        getRevenueAnalyticsEngine();
      },
    });

    this.register({
      name: 'notification-engine',
      dependencies: ['event-bus'],
      init: async () => {
        const { getNotificationEngineV2 } = await import('../notifications/notificationEngineV2.js');
        getNotificationEngineV2();
      },
    });

    this.register({
      name: 'agent-memory',
      dependencies: ['event-bus'],
      init: async () => {
        const { getAgentMemoryStore } = await import('../agent/memory/agentMemoryStore.js');
        getAgentMemoryStore();
      },
    });

    this.register({
      name: 'prompt-optimizer',
      dependencies: ['event-bus'],
      init: async () => {
        const { getPromptOptimizer } = await import('../agent/intelligence/promptOptimizer.js');
        getPromptOptimizer();
      },
    });

    this.register({
      name: 'task-planner',
      dependencies: ['event-bus', 'agent-memory'],
      init: async () => {
        const { getIntelligentPlanner } = await import('../agent/planner/intelligentPlanner.js');
        getIntelligentPlanner();
      },
    });

    this.register({
      name: 'workflow-automation',
      dependencies: ['event-bus', 'notification-engine'],
      init: async () => {
        const { getWorkflowEngine } = await import('../workflows/workflowAutomation.js');
        getWorkflowEngine();
      },
    });

    this.register({
      name: 'growth-engine',
      dependencies: ['event-bus'],
      init: async () => {
        const { getGrowthEngine } = await import('../analytics/growthEngine.js');
        getGrowthEngine();
      },
      optional: true,
    });

    this.register({
      name: 'recommendation-engine',
      dependencies: ['event-bus', 'growth-engine'],
      init: async () => {
        const { getRecommendationEngine } = await import('../recommendation/recommendationEngine.js');
        getRecommendationEngine();
      },
      optional: true,
    });

    this.register({
      name: 'perf-benchmark',
      dependencies: ['event-bus'],
      init: async () => {
        const { getPerfBenchmark } = await import('../observability/perfBenchmark.js');
        getPerfBenchmark();
      },
      optional: true,
    });

    this.register({
      name: 'admin-panel',
      dependencies: ['event-bus', 'tenant-isolation'],
      init: async () => {
        const { getAdminPanel } = await import('../admin/adminPanelController.js');
        getAdminPanel();
      },
    });

    this.register({
      name: 'webhook-delivery',
      dependencies: ['event-bus'],
      init: async () => {
        const { getWebhookManager } = await import('../webhooks/webhookDelivery.js');
        getWebhookManager();
      },
    });

    this.register({
      name: 'rate-limiter',
      dependencies: ['event-bus'],
      init: async () => {
        const { getRateLimiterV2 } = await import('../gateway/rateLimiterV2.js');
        getRateLimiterV2();
      },
    });
  }

  // -----------------------------------------------------------------------
  // Startup
  // -----------------------------------------------------------------------

  async start(): Promise<BootstrapResult> {
    if (this.started) {
      log.warn('Platform already started');
      return { success: true, startupTimeMs: 0, modulesLoaded: [...this.loadedModules], modulesFailed: [...this.failedModules], warnings: ['Already started'] };
    }

    const startTime = performance.now();
    log.info('🚀 Platform bootstrap starting...', { totalModules: this.modules.length });

    // Topological sort by dependencies
    const sorted = this.topologicalSort();

    for (const module of sorted) {
      // Check dependencies are loaded
      const missingDeps = (module.dependencies ?? []).filter((d) => !this.loadedModules.has(d));
      if (missingDeps.length > 0) {
        if (module.optional) {
          this.warnings.push(`Optional module '${module.name}' skipped: missing deps [${missingDeps.join(', ')}]`);
          continue;
        } else {
          this.failedModules.add(module.name);
          this.warnings.push(`Module '${module.name}' failed: missing deps [${missingDeps.join(', ')}]`);
          continue;
        }
      }

      try {
        const moduleStart = performance.now();
        await module.init();
        const moduleTime = Math.round(performance.now() - moduleStart);

        this.loadedModules.add(module.name);
        log.info(`  ✅ ${module.name} loaded (${moduleTime}ms)`);
      } catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error);

        if (module.optional) {
          this.warnings.push(`Optional module '${module.name}' failed: ${errMsg}`);
          log.warn(`  ⚠️  ${module.name} failed (optional)`, { error: errMsg });
        } else {
          this.failedModules.add(module.name);
          log.error(`  ❌ ${module.name} failed`, error as Error);
        }
      }
    }

    this.started = true;
    const startupTimeMs = Math.round(performance.now() - startTime);
    const success = this.failedModules.size === 0;

    // Emit startup event
    const bus = getEventBus();
    bus.fire('platform.started', {
      success,
      startupTimeMs,
      modulesLoaded: [...this.loadedModules],
      modulesFailed: [...this.failedModules],
    }, 'bootstrap');

    log.info(`🏁 Platform bootstrap complete`, {
      success,
      startupTimeMs,
      loaded: this.loadedModules.size,
      failed: this.failedModules.size,
      warnings: this.warnings.length,
    });

    return {
      success,
      startupTimeMs,
      modulesLoaded: [...this.loadedModules],
      modulesFailed: [...this.failedModules],
      warnings: [...this.warnings],
    };
  }

  // -----------------------------------------------------------------------
  // Health check
  // -----------------------------------------------------------------------

  async healthCheck(): Promise<Record<string, { healthy: boolean; latencyMs: number }>> {
    const results: Record<string, { healthy: boolean; latencyMs: number }> = {};

    for (const module of this.modules) {
      if (!this.loadedModules.has(module.name)) continue;

      const start = performance.now();
      try {
        if (module.healthCheck) {
          const healthy = await module.healthCheck();
          results[module.name] = { healthy, latencyMs: Math.round(performance.now() - start) };
        } else {
          results[module.name] = { healthy: true, latencyMs: Math.round(performance.now() - start) };
        }
      } catch {
        results[module.name] = { healthy: false, latencyMs: Math.round(performance.now() - start) };
      }
    }

    return results;
  }

  // -----------------------------------------------------------------------
  // Shutdown
  // -----------------------------------------------------------------------

  async shutdown(): Promise<void> {
    log.info('Platform shutting down...');

    const bus = getEventBus();
    await bus.emit('platform.shutting_down', {}, 'bootstrap');

    this.started = false;
    this.loadedModules.clear();
    this.failedModules.clear();
    this.warnings.length = 0;

    log.info('Platform shutdown complete');
  }

  // -----------------------------------------------------------------------
  // Topological sort
  // -----------------------------------------------------------------------

  private topologicalSort(): ModuleRegistration[] {
    const visited = new Set<string>();
    const result: ModuleRegistration[] = [];
    const moduleMap = new Map(this.modules.map((m) => [m.name, m]));

    const visit = (name: string) => {
      if (visited.has(name)) return;
      visited.add(name);

      const module = moduleMap.get(name);
      if (!module) return;

      for (const dep of module.dependencies ?? []) {
        visit(dep);
      }

      result.push(module);
    };

    for (const module of this.modules) {
      visit(module.name);
    }

    return result;
  }

  // -----------------------------------------------------------------------
  // Info
  // -----------------------------------------------------------------------

  isStarted(): boolean { return this.started; }
  getLoadedModules(): string[] { return [...this.loadedModules]; }
  getFailedModules(): string[] { return [...this.failedModules]; }
  getWarnings(): string[] { return [...this.warnings]; }
}

let _bootstrap: PlatformBootstrap | null = null;
export function getPlatformBootstrap(): PlatformBootstrap { if (!_bootstrap) _bootstrap = new PlatformBootstrap(); return _bootstrap; }
export function resetPlatformBootstrap(): void { _bootstrap = null; }
