export const runtime = 'nodejs';

import { createHash, randomBytes } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { handleApiV3 } from '@/lib/api/v3Handler';
import { writeAuditEvent } from '@/lib/api/audit';

const BodySchema = z
  .object({
    name: z.string().min(2).max(120).optional(),
    project_id: z.string().uuid().optional(),
    capabilities: z.record(z.string(), z.unknown()).optional()
  })
  .strict();

function sha256Hex(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function randomToken(prefix = 'ctxos_rnr_'): string {
  return `${prefix}${randomBytes(24).toString('hex')}`;
}

async function assertProjectBelongsToOrg(options: {
  admin: SupabaseClient;
  orgId: string;
  projectId: string;
}): Promise<void> {
  const { data, error } = await options.admin
    .from('projects')
    .select('id')
    .eq('id', options.projectId)
    .eq('org_id', options.orgId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error('Project not found');
}

async function insertRunnerToken(options: {
  admin: SupabaseClient;
  runnerId: string;
}): Promise<{ token: string; prefix: string; token_id: string }> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const token = randomToken();
    const hashed = sha256Hex(token);
    const prefix = token.slice(0, 12);
    const { data, error } = await options.admin
      .from('runner_tokens')
      .insert({
        runner_id: options.runnerId,
        token_prefix: prefix,
        hashed_token: hashed,
        status: 'active',
        last_used_at: new Date().toISOString()
      })
      .select('id')
      .single();

    if (error && error.code === '23505') continue;
    if (error) throw new Error(error.message);

    return { token, prefix, token_id: String((data as { id?: unknown })?.id ?? '') };
  }
  throw new Error('Failed to generate unique runner token.');
}

export async function POST(request: Request): Promise<Response> {
  return await handleApiV3(request, { endpoint: 'v3.runners.register' }, async (ctx) => {
    const body = await request.json().catch(() => null);
    const parsed = BodySchema.safeParse(body);
    if (!parsed.success) return Response.json({ error: 'Invalid request' }, { status: 400 });

    const name = parsed.data.name?.trim() || `runner-${ctx.auth.apiKeyId.slice(0, 8)}`;
    const projectId = parsed.data.project_id?.trim() || null;
    if (projectId) {
      await assertProjectBelongsToOrg({ admin: ctx.admin, orgId: ctx.auth.orgId, projectId });
    }

    const nowIso = ctx.now.toISOString();
    const { data: runner, error } = await ctx.admin
      .from('runners')
      .insert({
        org_id: ctx.auth.orgId,
        project_id: projectId,
        name,
        status: 'active',
        capabilities: parsed.data.capabilities ?? {},
        last_heartbeat_at: nowIso
      })
      .select(
        'id,org_id,project_id,name,status,capabilities,last_heartbeat_at,created_at,updated_at'
      )
      .single();
    if (error) throw new Error(error.message);

    const token = await insertRunnerToken({ admin: ctx.admin, runnerId: String(runner.id) });

    await writeAuditEvent(ctx.admin, {
      orgId: ctx.auth.orgId,
      actor: { type: 'api_key', id: ctx.auth.apiKeyId },
      action: 'runner.register',
      target: { type: 'runner', id: String(runner.id) },
      ip: ctx.ip,
      userAgent: ctx.userAgent,
      requestId: ctx.requestId,
      details: {
        project_id: projectId,
        name,
        token_prefix: token.prefix
      }
    });

    return Response.json(
      {
        runner,
        runner_token: {
          token: token.token,
          prefix: token.prefix
        }
      },
      { status: 201 }
    );
  });
}
