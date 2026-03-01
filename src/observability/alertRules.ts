import { createLogger } from '../core/logging/logger.js';

const log = createLogger('alert-engine');

export type AlertSeverity = 'info' | 'warning' | 'critical';

export interface AlertRule {
  id: string;
  name: string;
  severity: AlertSeverity;
  enabled: boolean;
  evaluate: () => { message: string; details?: Record<string, unknown> } | null;
}

export interface Alert {
  id: string;
  ruleId: string;
  severity: AlertSeverity;
  message: string;
  details?: Record<string, unknown>;
  triggeredAt: string;
}

type AlertChannel = 'log';

export const DEFAULT_ALERT_RULES: AlertRule[] = [
  {
    id: 'process.memory.high',
    name: 'High memory usage',
    severity: 'warning',
    enabled: true,
    evaluate: () => {
      const rssMb = Math.round(process.memoryUsage().rss / 1024 / 1024);
      if (rssMb > 1024) return { message: `RSS memory high: ${rssMb}MB`, details: { rssMb } };
      return null;
    },
  },
];

export class AlertEngine {
  private rules = new Map<string, AlertRule>();
  private active = new Map<string, Alert>();
  private history: Alert[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private listeners: Map<AlertChannel, Array<(alert: Alert) => void>> = new Map();

  constructor() {
    for (const rule of DEFAULT_ALERT_RULES) this.registerRule(rule);
  }

  addRule(rule: AlertRule): void {
    this.registerRule(rule);
  }

  registerRule(rule: AlertRule): void {
    this.rules.set(rule.id, rule);
  }

  getRules(): AlertRule[] {
    return Array.from(this.rules.values());
  }

  getActiveAlerts(): Alert[] {
    return Array.from(this.active.values());
  }

  getHistory(limit = 50): Alert[] {
    return this.history.slice(-limit).reverse();
  }

  onAlert(channel: AlertChannel, handler: (alert: Alert) => void): void {
    const list = this.listeners.get(channel) ?? [];
    list.push(handler);
    this.listeners.set(channel, list);
  }

  start(intervalMs: number): void {
    if (this.timer) return;
    const every = Math.max(1_000, Math.floor(intervalMs));
    this.timer = setInterval(() => {
      this.evaluateOnce();
    }, every);
    if (this.timer.unref) this.timer.unref();
    log.info('alerts.started', { intervalMs: every, rules: this.rules.size });
  }

  stop(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
    log.info('alerts.stopped');
  }

  evaluateOnce(): void {
    for (const rule of this.rules.values()) {
      if (!rule.enabled) continue;
      try {
        const result = rule.evaluate();
        if (result) {
          if (!this.active.has(rule.id)) {
            const alert: Alert = {
              id: `al_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
              ruleId: rule.id,
              severity: rule.severity,
              message: result.message,
              triggeredAt: new Date().toISOString(),
              ...(result.details ? { details: result.details } : {}),
            };
            this.active.set(rule.id, alert);
            this.history.push(alert);
            if (this.history.length > 5000) this.history = this.history.slice(-4000);

            const handlers = this.listeners.get('log') ?? [];
            for (const h of handlers) {
              try { h(alert); } catch { /* ignore */ }
            }
          }
        } else {
          this.active.delete(rule.id);
        }
      } catch (err) {
        log.warn('alerts.evaluate_failed', { ruleId: rule.id, error: err instanceof Error ? err.message : String(err) });
      }
    }
  }
}

let _engine: AlertEngine | null = null;

export function getAlertEngine(): AlertEngine {
  if (!_engine) _engine = new AlertEngine();
  return _engine;
}

export function resetAlertEngine(): void {
  if (_engine) _engine.stop();
  _engine = null;
}
