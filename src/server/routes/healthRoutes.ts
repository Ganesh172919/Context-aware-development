/**
 * Health Check Route Handlers
 *
 * Framework-agnostic handlers for Kubernetes-compatible health probes:
 *   - GET /health       → alive (always 200 if process runs)
 *   - GET /health/ready → dependencies checked
 *   - GET /health/live  → liveness (event-loop stall detection)
 */
import { getHealthChecker } from '../../observability/healthCheck.js';

/**
 * Basic alive check — always 200.
 */
export async function handleHealthAlive(): Promise<Response> {
  return Response.json({ status: 'ok', timestamp: new Date().toISOString() });
}

/**
 * Readiness check — runs all registered dependency checks.
 */
export async function handleHealthReady(): Promise<Response> {
  const checker = getHealthChecker();
  const result = await checker.ready();

  const status = result.status === 'healthy' ? 200 : 503;
  return Response.json(
    {
      status: result.status === 'healthy' ? 'ready' : 'not_ready',
      checks: result.checks,
      timestamp: new Date().toISOString(),
    },
    { status },
  );
}

/**
 * Liveness check — basic event-loop responsiveness.
 */
export async function handleHealthLive(): Promise<Response> {
  const start = performance.now();

  // Simple event-loop check: setTimeout should resolve quickly
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  const loopDelayMs = Math.round(performance.now() - start);

  const healthy = loopDelayMs < 500; // 500ms threshold
  const memUsage = process.memoryUsage();

  return Response.json(
    {
      status: healthy ? 'live' : 'degraded',
      loop_delay_ms: loopDelayMs,
      memory: {
        rss_mb: Math.round(memUsage.rss / 1024 / 1024),
        heap_used_mb: Math.round(memUsage.heapUsed / 1024 / 1024),
        heap_total_mb: Math.round(memUsage.heapTotal / 1024 / 1024),
      },
      uptime_seconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    },
    { status: healthy ? 200 : 503 },
  );
}
