export const runtime = 'nodejs';

import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { handleApiV1 } from '@/lib/api/v1Handler';
import { pruneBundleVersions } from '@/lib/api/metering';
import { writeAuditEvent } from '@/lib/api/audit';

const BundleShape = z
  .object({
    schema_version: z.number().int().positive(),
    generated_at: z.string().min(1)
  })
  .passthrough();

function sha256Hex(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

async function resolveProject(
  admin: { from: SupabaseClient['from'] },
  projectId: string,
  orgId: string
) {
  const { data, error } = await admin
    .from('projects')
    .select('id,org_id')
    .eq('id', projectId)
    .eq('org_id', orgId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ projectId: string }> }
): Promise<Response> {
  const { projectId } = await context.params;
  return await handleApiV1(request, { endpoint: 'v1.bundles.upload' }, async (ctx) => {
    const project = await resolveProject(ctx.admin, projectId, ctx.auth.orgId);
    if (!project) return Response.json({ error: 'Project not found' }, { status: 404 });

    const encoding = (request.headers.get('content-encoding') ?? '').toLowerCase().trim();
    const rawBytes = Buffer.from(await request.arrayBuffer());

    if (rawBytes.byteLength > ctx.entitlements.limits.bundleMaxBytes) {
      return Response.json(
        { error: `Bundle too large (max_bytes=${ctx.entitlements.limits.bundleMaxBytes}).` },
        { status: 413 }
      );
    }

    const jsonBytes = encoding === 'gzip' ? Buffer.from(gunzipSync(rawBytes)) : rawBytes;
    if (jsonBytes.byteLength > ctx.entitlements.limits.bundleMaxBytes) {
      return Response.json(
        {
          error: `Bundle too large after decompress (max_bytes=${ctx.entitlements.limits.bundleMaxBytes}).`
        },
        { status: 413 }
      );
    }

    const json = JSON.parse(jsonBytes.toString('utf8')) as unknown;
    const parsed = BundleShape.safeParse(json);
    if (!parsed.success) return Response.json({ error: 'Invalid bundle JSON' }, { status: 400 });

    const hash = sha256Hex(jsonBytes);
    const storedBytes = encoding === 'gzip' ? rawBytes : Buffer.from(gzipSync(jsonBytes));
    const storagePath = `${ctx.auth.orgId}/${projectId}/${hash}.json.gz`;

    const upload = await ctx.admin.storage
      .from('bundles')
      .upload(storagePath, storedBytes, { contentType: 'application/json', upsert: false });
    if (upload.error && upload.error.message && upload.error.message.includes('already exists')) {
      // idempotent
    } else if (upload.error) {
      throw new Error(upload.error.message);
    }

    const storedAt = new Date().toISOString();
    const { error: insertError } = await ctx.admin.from('bundle_versions').insert({
      project_id: projectId,
      hash,
      storage_path: storagePath,
      size_bytes: storedBytes.byteLength,
      created_at: storedAt
    });
    if (insertError && insertError.code !== '23505') {
      throw new Error(insertError.message);
    }

    // Enforce retention (best-effort; DB is source of truth, storage deletion follows).
    try {
      const pruned = await pruneBundleVersions({
        admin: ctx.admin,
        projectId,
        keepLast: ctx.entitlements.limits.bundleRetentionMaxVersions,
        keepDays: ctx.entitlements.limits.bundleRetentionDays
      });
      if (pruned.length > 0) {
        await ctx.admin.storage.from('bundles').remove(pruned);
      }
    } catch {
      // Ignore retention enforcement failures; ops can remediate.
    }

    await writeAuditEvent(ctx.admin, {
      orgId: ctx.auth.orgId,
      actor: { type: 'api_key', id: ctx.auth.apiKeyId },
      action: 'bundle.upload',
      target: { type: 'project', id: projectId },
      ip: ctx.ip,
      userAgent: ctx.userAgent,
      requestId: ctx.requestId,
      details: { hash, size_bytes: storedBytes.byteLength, stored_at: storedAt }
    });

    return Response.json({
      project_id: projectId,
      hash,
      stored_at: storedAt,
      size_bytes: storedBytes.byteLength
    });
  });
}
