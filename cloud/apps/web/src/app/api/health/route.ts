export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { createAdminClient } from '@/lib/supabase/admin';

/**
 * GET /api/health         → alive probe
 * GET /api/health?check=ready → readiness probe
 * GET /api/health?check=live  → liveness probe
 */
export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const check = url.searchParams.get('check');

  switch (check) {
    case 'ready':
      return handleHealthReady();
    case 'live':
      return handleHealthLive();
    default:
      return handleHealthAlive();
  }
}

async function handleHealthAlive(): Promise<Response> {
  return Response.json({ status: 'ok', timestamp: new Date().toISOString() });
}

async function handleHealthReady(): Promise<Response> {
  const checks: Array<{ name: string; status: 'healthy' | 'unhealthy'; detail?: string }> = [];

  try {
    const admin = createAdminClient();
    const { error } = await admin.from('orgs').select('id').limit(1);
    if (error) throw new Error(error.message);
    checks.push({ name: 'supabase', status: 'healthy' });
  } catch (error) {
    checks.push({
      name: 'supabase',
      status: 'unhealthy',
      detail: error instanceof Error ? error.message : 'unknown'
    });
  }

  const healthy = checks.every((c) => c.status === 'healthy');
  return Response.json(
    {
      status: healthy ? 'ready' : 'not_ready',
      checks,
      timestamp: new Date().toISOString()
    },
    { status: healthy ? 200 : 503 }
  );
}

async function handleHealthLive(): Promise<Response> {
  const start = performance.now();
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  const loopDelayMs = Math.round(performance.now() - start);

  const memUsage = process.memoryUsage();
  const healthy = loopDelayMs < 500;

  return Response.json(
    {
      status: healthy ? 'live' : 'degraded',
      loop_delay_ms: loopDelayMs,
      memory: {
        rss_mb: Math.round(memUsage.rss / 1024 / 1024),
        heap_used_mb: Math.round(memUsage.heapUsed / 1024 / 1024),
        heap_total_mb: Math.round(memUsage.heapTotal / 1024 / 1024)
      },
      uptime_seconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString()
    },
    { status: healthy ? 200 : 503 }
  );
}
