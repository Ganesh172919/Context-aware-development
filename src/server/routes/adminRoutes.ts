/**
 * Admin Status Route Handlers
 *
 * Internal admin endpoints for system observability:
 *   - GET /admin/alerts    → active alerts from alert engine
 *   - GET /admin/scheduler → scheduled task status
 *   - GET /admin/sessions  → active session overview
 *   - GET /admin/status    → combined system status
 */
import { getAlertEngine } from '../../observability/alertRules.js';
import { getScheduler } from '../../queue/scheduler.js';
import { getSessionManager } from '../../auth/sessionManager.js';
import { getTracer } from '../../observability/tracing.js';
import { isBootstrapped } from '../bootstrap.js';

/**
 * Get active alerts.
 */
export async function handleAdminAlerts(): Promise<Response> {
  const engine = getAlertEngine();
  return Response.json({
    active: engine.getActiveAlerts(),
    rules: engine.getRules().map((r) => ({
      id: r.id,
      name: r.name,
      severity: r.severity,
      enabled: r.enabled,
    })),
    history: engine.getHistory(20),
  });
}

/**
 * Get scheduler status.
 */
export async function handleAdminScheduler(): Promise<Response> {
  const scheduler = getScheduler();
  return Response.json({
    running: scheduler.isRunning,
    taskCount: scheduler.taskCount,
    tasks: scheduler.getStatus(),
  });
}

/**
 * Get active session overview.
 */
export async function handleAdminSessions(): Promise<Response> {
  const sessions = getSessionManager();
  return Response.json({
    activeSessions: sessions.activeCount,
  });
}

/**
 * Combined system status.
 */
export async function handleAdminStatus(): Promise<Response> {
  const alerts = getAlertEngine();
  const scheduler = getScheduler();
  const sessions = getSessionManager();
  const tracer = getTracer();

  return Response.json({
    bootstrapped: isBootstrapped(),
    uptime_seconds: Math.round(process.uptime()),
    memory: {
      rss_mb: Math.round(process.memoryUsage().rss / 1024 / 1024),
      heap_used_mb: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
    },
    alerts: {
      active: alerts.getActiveAlerts().length,
      rules: alerts.getRules().length,
    },
    scheduler: {
      running: scheduler.isRunning,
      tasks: scheduler.taskCount,
    },
    sessions: {
      active: sessions.activeCount,
    },
    tracing: {
      activeSpans: tracer.activeCount,
    },
    timestamp: new Date().toISOString(),
  });
}
