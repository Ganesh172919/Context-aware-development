/**
 * Server Bootstrap
 *
 * Central initialization / shutdown orchestrator for all infrastructure
 * singletons. Called once on startup by either:
 *   - CLI's preAction hook
 *   - Next.js instrumentation / first request
 *
 * Lifecycle order (start):
 *   1. Config → Logger → Secrets
 *   2. Event Bus → DI Container → Cache Manager
 *   3. Feature flags → Metrics → Tracer
 *   4. Health checks → Connection Pool → Storage
 *   5. Scheduler → Alerts → Sessions
 *   6. API Gateway → Billing → Abuse Detector → Dashboard
 *   7. Tool Registry → Compliance Checker
 *
 * Lifecycle order (shutdown):
 *   Reverse of the above.
 */
import { loadConfig } from '../core/config/configLoader.js';
import { getFeatureFlagStore } from '../core/config/featureFlags.js';
import { getContainer } from '../core/di/container.js';
import { getEventBus, EventTopics, resetEventBus } from '../core/events/eventBus.js';
import { createLogger } from '../core/logging/logger.js';
import { getApiVersionRegistry } from '../api/apiVersioning.js';
import { getCodeTemplateEngine } from '../agent/codegen/codeTemplateEngine.js';
import { getExecutionPersistence } from '../agent/execution/executionPersistence.js';
import { getLearningLoop } from '../agent/learning/learningLoop.js';
import { getSessionManager, resetSessionManager } from '../auth/sessionManager.js';
import { getConnectionPool, resetConnectionPool } from '../infra/database/connectionPool.js';
import { getStorageProvider, resetStorageProvider } from '../infra/storage/storageProvider.js';
import { getCacheManager, resetCacheManager } from '../infra/cacheManager.js';
import { getDistributedLockManager } from '../infra/coordination/distributedLock.js';
import { getConfigHotReload, resetConfigHotReload } from '../infra/config/configHotReload.js';
import { getMetricsCollector, METRICS } from '../observability/metricsCollector.js';
import { getHealthChecker, createDiskSpaceCheck, createFileSystemCheck, createMemoryCheck } from '../observability/healthCheck.js';
import { getTracer, resetTracer } from '../observability/tracing.js';
import { getAlertEngine, resetAlertEngine } from '../observability/alertRules.js';
import { getScheduler, resetScheduler } from '../queue/scheduler.js';
import { getWorkerOrchestrator, resetWorkerOrchestrator } from '../queue/workerOrchestrator.js';
import { getApiGateway } from '../gateway/apiGateway.js';
import { getGrpcGateway, resetGrpcGateway } from '../gateway/grpcGateway.js';
import { getUsageMeter } from '../billing/usageMeter.js';
import { getRevenueAnalytics } from '../billing/revenueAnalytics.js';
import { getLicenseEntitlementEngine } from '../billing/licenseEntitlementEngine.js';
import { getRevenueForecaster } from '../billing/revenueForecaster.js';
import { getUsageBasedPricingEngine } from '../billing/usageBasedPricingEngine.js';
import { getAgentExecutionService } from '../services/agentExecutionService.js';
import { getSubscriptionService } from '../services/subscriptionService.js';
import { getUserProfileService } from '../services/userProfileService.js';
import { getAuditLogger } from '../security/auditLog.js';
import { getComplianceAutomation } from '../security/complianceAutomation.js';
import { getDataEncryptionPipeline } from '../security/dataEncryptionPipeline.js';
import { getSecretsManager } from '../security/secretsManager.js';

const log = createLogger('bootstrap');

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

let _bootstrapped = false;
let _shutdownRegistered = false;

// ---------------------------------------------------------------------------
// Bootstrap
// ---------------------------------------------------------------------------

export interface BootstrapOptions {
  /** Skip secret loading (e.g. in test environments). */
  skipSecrets?: boolean;
  /** Skip the scheduler (useful for short CLI commands). */
  skipScheduler?: boolean;
  /** Skip alert engine evaluation loop. */
  skipAlerts?: boolean;
  /** Skip DB connection pool initialization. */
  skipDatabase?: boolean;
  /** Skip registering health checks. */
  skipHealthChecks?: boolean;
  /** Skip config hot-reload polling loop. */
  skipHotReload?: boolean;
  /** Skip initializing worker/job orchestrator. */
  skipWorkers?: boolean;
  /** Skip initializing gRPC gateway. */
  skipGrpc?: boolean;
  /** Environment override (defaults to NODE_ENV). */
  env?: string;
}

/**
 * Initialize all infrastructure singletons in dependency order.
 * Safe to call multiple times — subsequent calls are no-ops.
 */
export async function bootstrapServer(
  options: BootstrapOptions = {},
): Promise<void> {
  if (_bootstrapped) return;

  const startMs = performance.now();
  const env = options.env ?? process.env.NODE_ENV ?? 'development';

  // Phase 1 — Config + Logger + Secrets
  log.info('Bootstrapping ContextOS infrastructure', { env });

  try {
    await loadConfig();
    log.debug('Configuration loaded');
  } catch (err) {
    log.warn('Config load failed, using defaults', {
      error: err instanceof Error ? err.message : String(err),
    });
  }

  if (!options.skipSecrets) {
    try {
      const sm = getSecretsManager();
      const result = sm.loadFromEnv();
      log.debug('Secrets loaded', { loaded: result.loaded.length });
    } catch (err) {
      // Non-fatal for dev — some secrets may be optional
      log.warn('Some secrets missing', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // Phase 2 — Event Bus + DI Container + Cache
  const eventBus = getEventBus();
  getContainer(); // warm up DI container
  getCacheManager();
  log.debug('Event bus, DI container, and cache manager initialized');

  // Phase 3 — Feature flags + Metrics + Tracer
  getFeatureFlagStore();
  const metrics = getMetricsCollector();
  metrics.incCounter(METRICS.HTTP_REQUESTS_TOTAL, { status: '0', method: 'BOOT', route: '/bootstrap' });
  getTracer('contextos');

  // Phase 4 — Health checks + Connection Pool + Storage
  if (!options.skipHealthChecks) {
    const health = getHealthChecker();
    health.registerCheck('filesystem', createFileSystemCheck('/tmp'));
    health.registerCheck('memory', createMemoryCheck(512));
    health.registerCheck('disk_space', createDiskSpaceCheck('/tmp', 100));
  }

  if (!options.skipDatabase) {
    const pool = getConnectionPool();
    await pool.initialize();
    log.debug('Connection pool initialized');
  }

  getStorageProvider();
  log.debug('Storage provider initialized');

  // Phase 5 — Scheduler + Alerts + Sessions
  const meter = getUsageMeter();
  const audit = getAuditLogger();
  if (!options.skipScheduler) {
    const scheduler = getScheduler();

    // Register default scheduled tasks
    scheduler.register({
      name: 'usage-cleanup',
      schedule: 'daily',
      handler: async () => {
        const cleaned = meter.cleanup();
        log.debug('Usage data cleaned up', { periodsRemoved: cleaned });
      },
    });

    scheduler.register({
      name: 'audit-flush',
      schedule: 'every:5m',
      handler: async () => {
        await audit.flush();
      },
    });

    scheduler.start();
    log.debug('Scheduler started');
  }

  if (!options.skipAlerts) {
    const alertEngine = getAlertEngine();
    alertEngine.onAlert('log', (alert) => {
      log.warn('ALERT', {
        ruleId: alert.ruleId,
        severity: alert.severity,
        message: alert.message,
      });
    });
    alertEngine.start(60_000); // evaluate every 60s
    log.debug('Alert engine started');
  }

  getSessionManager();

  // Phase 6 — API Gateway + Billing + Abuse Detection + Dashboard
  getApiGateway();
  getApiVersionRegistry();
  getRevenueAnalytics();
  log.debug('API gateway, billing, webhooks, and dashboard initialized');

  // Phase 7 — Security + Observability + Tools
  // Security pruned
  log.debug('Security, observability, and tool registry initialized');

  // Phase 8 — SaaS Transformation Modules
  // Domain
  getUserProfileService();
  getAgentExecutionService();
  getSubscriptionService();

  // Agent
  getExecutionPersistence();
  getCodeTemplateEngine();
  getLearningLoop();

  // Revenue
  getUsageBasedPricingEngine();
  getLicenseEntitlementEngine();
  getRevenueForecaster();

  // Infra
  getDistributedLockManager();
  if (!options.skipHotReload) {
    getConfigHotReload().startPolling();
  }
  if (!options.skipWorkers) {
    getWorkerOrchestrator();
  }
  if (!options.skipGrpc) {
    getGrpcGateway();
  }

  // Security/Compliance
  getDataEncryptionPipeline();
  getComplianceAutomation();
  
  log.debug('SaaS transformation modules initialized');

  // Emit server started event
  eventBus.emitSync(EventTopics.SERVER_STARTED, { timestamp: new Date().toISOString() });

  // Register graceful shutdown
  if (!_shutdownRegistered) {
    const signals: NodeJS.Signals[] = ['SIGTERM', 'SIGINT'];
    for (const signal of signals) {
      process.on(signal, async () => {
        log.info(`Received ${signal}, shutting down...`);
        await shutdownServer();
        process.exit(0);
      });
    }
    _shutdownRegistered = true;
  }

  _bootstrapped = true;
  const durationMs = Math.round(performance.now() - startMs);
  log.info('Bootstrap complete', { durationMs, env });
}

// ---------------------------------------------------------------------------
// Shutdown
// ---------------------------------------------------------------------------

/**
 * Gracefully shut down all infrastructure singletons (reverse order).
 */
export async function shutdownServer(): Promise<void> {
  if (!_bootstrapped) return;
  log.info('Shutting down infrastructure...');

  // Emit shutdown event
  getEventBus().emitSync(EventTopics.SERVER_STOPPING, { timestamp: new Date().toISOString() });

  // Phase 8 reverse — SaaS Transformation Modules
  // SaaS modules pruned

  // Phase 7 reverse — Security + Observability + Tools
  // Security pruned

  // Phase 6 reverse — API + Billing + Dashboard
  // API modules pruned

  // Phase 5 reverse — Flush audit, stop scheduler/alerts/sessions
  try {
    await getAuditLogger().flush();
  } catch {}
  resetScheduler();
  resetAlertEngine();
  resetSessionManager();
  resetConfigHotReload();
  resetWorkerOrchestrator();
  resetGrpcGateway();

  // Phase 4 reverse — Connection Pool + Storage
  resetConnectionPool();
  resetStorageProvider();

  // Phase 3 reverse — Tracer
  resetTracer();

  // Phase 2 reverse — Cache + Event Bus
  resetCacheManager();
  resetEventBus();

  _bootstrapped = false;
  log.info('Shutdown complete');
}

/**
 * Check if server is bootstrapped.
 */
export function isBootstrapped(): boolean {
  return _bootstrapped;
}
