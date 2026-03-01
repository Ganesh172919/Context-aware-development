import { createLogger } from '../core/logging/logger.js';
import { getEventBus } from '../core/events/eventBus.js';
import { getMetricsCollector } from '../observability/metricsCollector.js';
import { getSubscriptionManager } from '../billing/subscriptionManager.js';
import { getTokenTracker } from '../billing/tokenTracker.js';
import { getApiKeyManager } from '../auth/apiKeyManager.js';
import { getUsageMeter } from '../billing/usageMeter.js';
import { getScheduler } from '../queue/scheduler.js';
import { getAlertEngine } from '../observability/alertRules.js';

const log = createLogger('saas-bootstrap');

export type ComponentStatus = 'up' | 'degraded' | 'down';

export interface ComponentHealth {
  status: ComponentStatus;
  message?: string;
}

export interface SaaSHealthReport {
  status: 'healthy' | 'degraded' | 'unhealthy';
  uptime: number;
  timestamp: string;
  components: Record<string, ComponentHealth>;
}

export interface SaaSPlatform {
  healthCheck: () => SaaSHealthReport;
}

function computeOverall(components: Record<string, ComponentHealth>): SaaSHealthReport['status'] {
  const statuses = Object.values(components).map((c) => c.status);
  if (statuses.some((s) => s === 'down')) return 'unhealthy';
  if (statuses.some((s) => s === 'degraded')) return 'degraded';
  return 'healthy';
}

export function createSaaSPlatform(): SaaSPlatform {
  const startedAt = Date.now();

  return {
    healthCheck: (): SaaSHealthReport => {
      const components: Record<string, ComponentHealth> = {};

      const check = (name: string, fn: () => void): void => {
        try {
          fn();
          components[name] = { status: 'up' };
        } catch (err) {
          components[name] = { status: 'down', message: err instanceof Error ? err.message : String(err) };
        }
      };

      check('eventBus', () => { getEventBus(); });
      check('metrics', () => { getMetricsCollector(); });
      check('billing.subscriptions', () => { getSubscriptionManager(); });
      check('billing.tokens', () => { getTokenTracker(); });
      check('auth.apiKeys', () => { getApiKeyManager(); });
      check('billing.usageMeter', () => { getUsageMeter(); });
      check('scheduler', () => { getScheduler(); });
      check('alerts', () => { getAlertEngine(); });

      const report: SaaSHealthReport = {
        status: computeOverall(components),
        uptime: Math.round((Date.now() - startedAt) / 1000),
        timestamp: new Date().toISOString(),
        components,
      };

      log.debug('health.report', { status: report.status });
      return report;
    },
  };
}

let _platform: SaaSPlatform | null = null;

export function getSaaSPlatform(): SaaSPlatform {
  if (!_platform) _platform = createSaaSPlatform();
  return _platform;
}

export function resetSaaSPlatform(): void {
  _platform = null;
}

