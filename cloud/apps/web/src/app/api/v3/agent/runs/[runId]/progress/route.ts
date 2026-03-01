export const runtime = 'nodejs';

import { z } from 'zod';
import { handleApiV3 } from '@/lib/api/v3Handler';

const QuerySchema = z
  .object({
    attempt: z.number().int().min(1).max(20).optional(),
    limit: z.number().int().min(1).max(500).default(200)
  })
  .strict();

function parseQuery(request: Request): { attempt?: number; limit: number } | null {
  const url = new URL(request.url);
  const attemptRaw = url.searchParams.get('attempt');
  const limitRaw = url.searchParams.get('limit');
  const parsed = QuerySchema.safeParse({
    attempt: attemptRaw ? Number(attemptRaw) : undefined,
    limit: limitRaw ? Number(limitRaw) : undefined
  });
  return parsed.success ? parsed.data : null;
}

export async function GET(
  request: Request,
  context: { params: Promise<{ runId: string }> }
): Promise<Response> {
  const { runId } = await context.params;
  const query = parseQuery(request);
  if (!query) return Response.json({ error: 'Invalid query' }, { status: 400 });

  return await handleApiV3(
    request,
    {
      endpoint: 'v3.agent_runs.progress.list',
      allowSessionAuth: true
    },
    async (ctx) => {
      const { data: run, error: runError } = await ctx.admin
        .from('agent_runs')
        .select('id,org_id,attempts')
        .eq('id', runId)
        .eq('org_id', ctx.auth.orgId)
        .maybeSingle();
      if (runError) throw new Error(runError.message);
      if (!run) return Response.json({ error: 'Run not found' }, { status: 404 });

      const latestAttempt = Math.max(1, Number((run as any).attempts ?? 1));
      const attempt = query.attempt ?? latestAttempt;

      const { data: progressRows, error: progressError } = await ctx.admin
        .from('agent_run_progress')
        .select('phase,pct,message,updated_at,attempt')
        .eq('org_id', ctx.auth.orgId)
        .eq('run_id', runId)
        .eq('attempt', attempt)
        .order('updated_at', { ascending: true })
        .limit(query.limit);
      if (progressError) throw new Error(progressError.message);

      return Response.json({
        run_id: runId,
        attempt,
        progress: progressRows ?? []
      });
    }
  );
}

