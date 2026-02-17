export const runtime = 'nodejs';

import { z } from 'zod';
import { createHash, randomBytes } from 'node:crypto';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { resolveRequestContext } from '@/lib/api/requestContext';
import { logEvent } from '@/lib/obs/logger';
import { writeAuditEvent } from '@/lib/api/audit';

const BodySchema = z
  .object({
    org_id: z.string().uuid(),
    name: z.string().min(1).max(80)
  })
  .strict();

function sha256Hex(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function newApiKey(): { plain: string; prefix: string; hash: string } {
  const plain = `ctxos_sk_${randomBytes(24).toString('base64url')}`;
  const prefix = plain.slice(0, 12);
  return { plain, prefix, hash: sha256Hex(plain) };
}

export async function POST(request: Request): Promise<Response> {
  const req = resolveRequestContext(request);
  const startedAt = Date.now();
  logEvent('info', 'internal_api_start', {
    request_id: req.requestId,
    endpoint: 'internal.api_keys.create'
  });

  const supabase = await createSupabaseServerClient();
  const {
    data: { user }
  } = await supabase.auth.getUser();
  if (!user)
    return Response.json(
      { ok: false, error: 'Unauthorized', request_id: req.requestId },
      { status: 401, headers: { 'x-request-id': req.requestId } }
    );

  const body = await request.json().catch(() => null);
  const parsed = BodySchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { ok: false, error: 'Invalid request', request_id: req.requestId },
      { status: 400, headers: { 'x-request-id': req.requestId } }
    );
  }

  const key = newApiKey();
  const { error } = await supabase.from('api_keys').insert({
    org_id: parsed.data.org_id,
    user_id: user.id,
    name: parsed.data.name,
    key_prefix: key.prefix,
    hashed_key: key.hash,
    status: 'active'
  });
  if (error)
    return Response.json(
      { ok: false, error: error.message, request_id: req.requestId },
      { status: 500, headers: { 'x-request-id': req.requestId } }
    );

  // Audit via service role (RLS for audit table is read-only for members).
  const admin = createAdminClient();
  await writeAuditEvent(admin, {
    orgId: parsed.data.org_id,
    actor: { type: 'user', id: user.id },
    action: 'api_key.create',
    target: { type: 'api_key_prefix', id: key.prefix },
    ip: req.ip,
    userAgent: req.userAgent,
    requestId: req.requestId,
    details: { name: parsed.data.name }
  });

  const response = Response.json(
    { ok: true, api_key: key.plain, request_id: req.requestId },
    { headers: { 'x-request-id': req.requestId } }
  );
  logEvent('info', 'internal_api_end', {
    request_id: req.requestId,
    endpoint: 'internal.api_keys.create',
    status_code: 200,
    elapsed_ms: Date.now() - startedAt
  });
  return response;
}
