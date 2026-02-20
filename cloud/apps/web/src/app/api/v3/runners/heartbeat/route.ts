export const runtime = 'nodejs';

import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { resolveRequestContext } from '@/lib/api/requestContext';
import { requireRunnerAuth } from '@/lib/api/runnerAuth';
import { logEvent } from '@/lib/obs/logger';

const BodySchema = z
  .object({
    status: z.enum(['active', 'inactive']).optional(),
    metadata: z.record(z.string(), z.unknown()).optional()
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

    const nowIso = new Date().toISOString();
    const { error } = await admin
      .from('runners')
      .update({
        last_heartbeat_at: nowIso,
        ...(parsed.data.status ? { status: parsed.data.status } : {}),
        updated_at: nowIso
      })
      .eq('id', auth.runnerId)
      .eq('org_id', auth.orgId);
    if (error) throw new Error(error.message);

    logEvent('info', 'runner_heartbeat', {
      request_id: req.requestId,
      runner_id: auth.runnerId,
      org_id: auth.orgId,
      project_id: auth.projectId
    });

    return Response.json(
      {
        ok: true,
        runner_id: auth.runnerId,
        org_id: auth.orgId,
        project_id: auth.projectId,
        server_time: nowIso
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
