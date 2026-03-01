export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { getMetricsCollector } from '@/lib/obs/metricsCollector';

/**
 * GET /api/metrics         → Prometheus text format
 * GET /api/metrics?format=json → JSON format
 */
export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const format = url.searchParams.get('format');

  const metrics = getMetricsCollector();

  if (format === 'json') {
    return Response.json(
      { metrics: metrics.toJSON(), timestamp: new Date().toISOString() },
      { headers: { 'Cache-Control': 'no-cache, no-store' } }
    );
  }

  const text = metrics.toPrometheusText();
  return new Response(text, {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; version=0.0.4; charset=utf-8',
      'Cache-Control': 'no-cache, no-store'
    }
  });
}
