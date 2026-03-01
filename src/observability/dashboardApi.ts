import { createLogger } from '../core/logging/logger.js';

const log = createLogger('dashboard-api');

export type DashboardAlertLevel = 'info' | 'warning' | 'error' | 'critical';

export interface DashboardMetric {
  name: string;
  value: number;
  recordedAt: string;
}

export interface DashboardAlert {
  level: DashboardAlertLevel;
  message: string;
  recordedAt: string;
}

export interface DashboardSnapshot {
  health: {
    status: 'healthy' | 'degraded' | 'down';
    updatedAt: string;
  };
  metrics: DashboardMetric[];
  alerts: DashboardAlert[];
}

export class DashboardApi {
  private readonly metrics: DashboardMetric[] = [];
  private readonly alerts: DashboardAlert[] = [];
  private readonly maxMetrics: number;
  private readonly maxAlerts: number;

  constructor(options?: { maxMetrics?: number; maxAlerts?: number }) {
    this.maxMetrics = Math.max(50, Math.floor(options?.maxMetrics ?? 5_000));
    this.maxAlerts = Math.max(50, Math.floor(options?.maxAlerts ?? 1_000));
  }

  recordMetric(name: string, value: number): void {
    const metric: DashboardMetric = { name, value, recordedAt: new Date().toISOString() };
    this.metrics.push(metric);
    if (this.metrics.length > this.maxMetrics) {
      this.metrics.splice(0, this.metrics.length - this.maxMetrics);
    }
  }

  addAlert(level: DashboardAlertLevel, message: string): void {
    const alert: DashboardAlert = { level, message, recordedAt: new Date().toISOString() };
    this.alerts.push(alert);
    if (this.alerts.length > this.maxAlerts) {
      this.alerts.splice(0, this.alerts.length - this.maxAlerts);
    }
    log.warn('dashboard.alert', { level, message });
  }

  getSnapshot(): DashboardSnapshot {
    const status = this.computeHealthStatus();
    return {
      health: { status, updatedAt: new Date().toISOString() },
      metrics: [...this.metrics],
      alerts: [...this.alerts],
    };
  }

  reset(): void {
    this.metrics.length = 0;
    this.alerts.length = 0;
  }

  private computeHealthStatus(): DashboardSnapshot['health']['status'] {
    // Minimal logic: errors/critical degrade health; severe volume could mark down later.
    const recent = this.alerts.slice(-50);
    if (recent.some((a) => a.level === 'critical')) return 'down';
    if (recent.some((a) => a.level === 'error')) return 'degraded';
    return 'healthy';
  }
}

let _dashboard: DashboardApi | null = null;

export function getDashboardApi(): DashboardApi {
  if (!_dashboard) _dashboard = new DashboardApi();
  return _dashboard;
}

export function resetDashboardApi(): void {
  if (_dashboard) _dashboard.reset();
  _dashboard = null;
}

