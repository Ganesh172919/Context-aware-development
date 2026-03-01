export const runtime = 'nodejs';

import { CloudV3 } from '@contextos/contracts';
import { createAdminClient } from '@/lib/supabase/admin';
import { resolveRequestContext } from '@/lib/api/requestContext';
import { requireRunnerAuth } from '@/lib/api/runnerAuth';
import { logEvent } from '@/lib/obs/logger';

const BodySchema = CloudV3.RunnerProgressRequestSchema;

export async function POST(request: Request): Promise<Response> {
  const req = resolveRequestContext(request);
  const admin = createAdminClient();

  try {
    const runnerAuth = await requireRunnerAuth(request, { admin });
    const body = await request.json().catch(() => null);
    const parsed = BodySchema.safeParse(body);

    if (!parsed.success) {
      return Response.json(
        { error: 'Invalid request', details: parsed.error.issues, request_id: req.requestId },
        { status: 400, headers: { 'x-request-id': req.requestId } }
      );
    }

    const nowIso = new Date().toISOString();

    // Upsert progress — one row per (run_id, attempt, phase)
    const { error: upsertError } = await admin.from('agent_run_progress').upsert(
      {
        org_id: runnerAuth.orgId,
        run_id: parsed.data.run_id,
        attempt: parsed.data.attempt,
        phase: parsed.data.phase,
        pct: parsed.data.pct,
        message: parsed.data.message,
        updated_at: nowIso
      },
      { onConflict: 'run_id,attempt,phase' }
    );

    if (upsertError) throw new Error(upsertError.message);

    logEvent('debug', 'runner_progress', {
      request_id: req.requestId,
      runner_id: runnerAuth.runnerId,
      run_id: parsed.data.run_id,
      phase: parsed.data.phase,
      pct: parsed.data.pct
    });

    return Response.json(
      { ok: true, run_id: parsed.data.run_id, phase: parsed.data.phase, pct: parsed.data.pct },
      { headers: { 'x-request-id': req.requestId } }
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    const status = message.toLowerCase().includes('unauthorized') ? 401 : 500;
    return Response.json(
      { error: message, request_id: req.requestId },
      { status, headers: { 'x-request-id': req.requestId } }
    );
  }
}
