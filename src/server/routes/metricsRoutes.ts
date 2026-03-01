/**
 * Metrics Route Handlers
 *
 * Exposes collected metrics in two formats:
 *   - GET /metrics      → Prometheus text exposition format
 *   - GET /metrics/json → JSON for internal dashboards
 */
import { getMetricsCollector } from '../../observability/metricsCollector.js';

/**
 * Prometheus text exposition format.
 */
export async function handleMetricsPrometheus(): Promise<Response> {
  const metrics = getMetricsCollector();
  const text = metrics.toPrometheusText();

  return new Response(text, {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; version=0.0.4; charset=utf-8',
      'Cache-Control': 'no-cache, no-store',
    },
  });
}

/**
 * JSON format for dashboards.
 */
export async function handleMetricsJson(): Promise<Response> {
  const metrics = getMetricsCollector();
  const data = metrics.toJSON();

  return Response.json({
    metrics: data,
    timestamp: new Date().toISOString(),
  });
}
