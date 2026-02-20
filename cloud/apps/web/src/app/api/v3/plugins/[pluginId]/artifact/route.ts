export const runtime = 'nodejs';

import { handleApiV3 } from '@/lib/api/v3Handler';

export async function GET(
  request: Request,
  context: { params: Promise<{ pluginId: string }> }
): Promise<Response> {
  const { pluginId } = await context.params;
  return await handleApiV3(request, { endpoint: 'v3.plugins.artifact.get' }, async (ctx) => {
    const { data: plugin, error } = await ctx.admin
      .from('plugins')
      .select(
        'id,org_id,visibility,status,version,entrypoint,artifact_path,artifact_sha256,artifact_size_bytes'
      )
      .eq('id', pluginId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!plugin || plugin.status !== 'active') {
      return Response.json({ error: 'Plugin not found' }, { status: 404 });
    }

    const visibleToOrg =
      plugin.visibility === 'public' || String(plugin.org_id) === String(ctx.auth.orgId);
    if (!visibleToOrg) {
      return Response.json({ error: 'Plugin not found' }, { status: 404 });
    }

    const artifactPath = String((plugin as any).artifact_path ?? '').trim();
    if (!artifactPath) {
      return Response.json({ error: 'Plugin has no artifact' }, { status: 404 });
    }

    const download = await ctx.admin.storage.from('plugin-artifacts').download(artifactPath);
    if (download.error) throw new Error(download.error.message);
    const blob = download.data;
    const buf = Buffer.from(await blob.arrayBuffer());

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

    return new Response(buf, { status: 200, headers });
  });
}
