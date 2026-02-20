export const runtime = 'nodejs';

import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { resolveRequestContext } from '@/lib/api/requestContext';
import { requireRunnerAuth } from '@/lib/api/runnerAuth';
import { logEvent } from '@/lib/obs/logger';

const BodySchema = z
  .object({
    limit: z.number().int().min(1).max(25).default(5)
  })
  .strict();

function errorStatusForMessage(message: string): number {
  const normalized = message.trim().toLowerCase();
  if (normalized === 'unauthorized') return 401;
  if (normalized.startsWith('missing authorization')) return 401;
  if (normalized.startsWith('invalid request')) return 400;
  return 500;
}

export async function POST(request: Request): Promise<Response> {
  const req = resolveRequestContext(request);
  const admin = createAdminClient();

  try {
    const auth = await requireRunnerAuth(request, { admin });
    const body = await request.json().catch(() => ({}));
    const parsed = BodySchema.safeParse(body);
    if (!parsed.success) {
      return Response.json(
        { error: 'Invalid request', request_id: req.requestId },
        { status: 400, headers: { 'x-request-id': req.requestId } }
      );
    }

    const { data, error } = await admin.rpc('claim_run_assignments', {
      p_runner_id: auth.runnerId,
      p_limit: parsed.data.limit
    });
    if (error) throw new Error(error.message);

    const assignments = Array.isArray(data) ? data : [];
    const nowIso = new Date().toISOString();

    // Transition corresponding runs to running (best-effort).
    const runIds = assignments
      .map((row) => String((row as Record<string, unknown>).run_id ?? '').trim())
      .filter((id) => id.length > 0);
    if (runIds.length > 0) {
      await admin
        .from('agent_runs')
        .update({
          status: 'running',
          started_at: nowIso,
          updated_at: nowIso,
          error: null
        })
        .in('id', runIds)
        .eq('org_id', auth.orgId);
    }

    logEvent('info', 'runner_claim', {
      request_id: req.requestId,
      runner_id: auth.runnerId,
      org_id: auth.orgId,
      claimed: assignments.length
    });

    return Response.json(
      {
        ok: true,
        runner_id: auth.runnerId,
        claimed: assignments
      },
      { headers: { 'x-request-id': req.requestId } }
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    const statusCode = errorStatusForMessage(message);
    return Response.json(
      { error: message, request_id: req.requestId },
      { status: statusCode, headers: { 'x-request-id': req.requestId } }
    );
  }
}
