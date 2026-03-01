export const runtime = 'nodejs';

import { computeArtifactHash } from '@/lib/domain/plugins/pluginSigning';
import { createAdminClient } from '@/lib/supabase/admin';
import { resolveRequestContext } from '@/lib/api/requestContext';
import { requireRunnerAuth } from '@/lib/api/runnerAuth';
import { handleApiV3 } from '@/lib/api/v3Handler';
import { logEvent } from '@/lib/obs/logger';

function bearerToken(request: Request): string | null {
  const header = request.headers.get('authorization') ?? '';
  const match = header.match(/^Bearer\s+(.+)\s*$/i);
  return match?.[1]?.trim() || null;
}

function isRunnerToken(token: string): boolean {
  // Default token prefix from runner registration endpoint.
  return token.startsWith('ctxos_rnr_');
}

async function downloadPluginArtifact(options: {
  admin: ReturnType<typeof createAdminClient>;
  orgId: string;
  pluginId: string;
}): Promise<Response> {
  const { data: plugin, error } = await options.admin
    .from('plugins')
    .select(
      'id,org_id,visibility,status,version,entrypoint,artifact_path,artifact_sha256,artifact_size_bytes,artifact_signature,artifact_signing_public_key,artifact_signing_algorithm'
    )
    .eq('id', options.pluginId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!plugin || plugin.status !== 'active') {
    return Response.json({ error: 'Plugin not found' }, { status: 404 });
  }

  const visibleToOrg =
    plugin.visibility === 'public' || String(plugin.org_id) === String(options.orgId);
  if (!visibleToOrg) {
    return Response.json({ error: 'Plugin not found' }, { status: 404 });
  }

  const artifactPath = String((plugin as any).artifact_path ?? '').trim();
  if (!artifactPath) {
    return Response.json({ error: 'Plugin has no artifact' }, { status: 404 });
  }

  const download = await options.admin.storage.from('plugin-artifacts').download(artifactPath);
  if (download.error) throw new Error(download.error.message);
  const blob = download.data;
  const buf = Buffer.from(await blob.arrayBuffer());

  const expectedSha = String((plugin as any).artifact_sha256 ?? '').trim().toLowerCase();
  if (expectedSha) {
    const actualSha = computeArtifactHash(buf).trim().toLowerCase();
    if (actualSha !== expectedSha) {
      logEvent('error', 'plugin_artifact_integrity_mismatch', {
        plugin_id: options.pluginId,
        expected_sha256: expectedSha,
        actual_sha256: actualSha
      });
      return Response.json({ error: 'Plugin artifact integrity check failed' }, { status: 500 });
    }
  }

  const headers = new Headers();
  headers.set('content-type', 'application/octet-stream');
  const version = String((plugin as any).version ?? '').trim();
  if (version) headers.set('x-contextos-plugin-version', version);
  const entrypoint = String((plugin as any).entrypoint ?? '').trim();
  if (entrypoint) headers.set('x-contextos-plugin-entrypoint', entrypoint);
  const sha = String((plugin as any).artifact_sha256 ?? '').trim();
  if (sha) headers.set('x-contextos-artifact-sha256', sha);
  const size = Number((plugin as any).artifact_size_bytes ?? 0);
  if (Number.isFinite(size) && size > 0) headers.set('x-contextos-artifact-size', String(size));
  const signature = String((plugin as any).artifact_signature ?? '').trim();
  if (signature) headers.set('x-contextos-artifact-signature', signature);
  const signingPublicKey = String((plugin as any).artifact_signing_public_key ?? '').trim();
  if (signingPublicKey)
    headers.set('x-contextos-artifact-signing-public-key', signingPublicKey);
  const signingAlgorithm = String((plugin as any).artifact_signing_algorithm ?? '').trim();
  if (signingAlgorithm)
    headers.set('x-contextos-artifact-signing-algorithm', signingAlgorithm);

  return new Response(buf, { status: 200, headers });
}

export async function GET(
  request: Request,
  context: { params: Promise<{ pluginId: string }> }
): Promise<Response> {
  const { pluginId } = await context.params;
  const req = resolveRequestContext(request);
  const token = bearerToken(request);

  // Support runner-first installs/executions by allowing runner tokens to fetch artifacts.
  if (token && isRunnerToken(token)) {
    const admin = createAdminClient();
    try {
      const runnerAuth = await requireRunnerAuth(request, { admin });
      const response = await downloadPluginArtifact({
        admin,
        orgId: runnerAuth.orgId,
        pluginId
      });
      response.headers.set('x-request-id', req.requestId);
      return response;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unauthorized';
      const status = message.toLowerCase().includes('unauthorized') ? 401 : 500;
      return Response.json(
        { error: message, request_id: req.requestId },
        { status, headers: { 'x-request-id': req.requestId } }
      );
    }
  }

  return await handleApiV3(request, { endpoint: 'v3.plugins.artifact.get' }, async (ctx) => {
    return await downloadPluginArtifact({
      admin: ctx.admin as ReturnType<typeof createAdminClient>,
      orgId: ctx.auth.orgId,
      pluginId
    });
  });
}
