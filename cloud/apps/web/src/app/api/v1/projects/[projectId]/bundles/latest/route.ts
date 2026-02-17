export const runtime = 'nodejs';

import { handleApiV1 } from '@/lib/api/v1Handler';
import { writeAuditEvent } from '@/lib/api/audit';

export async function GET(
  request: Request,
  context: { params: Promise<{ projectId: string }> }
): Promise<Response> {
  const { projectId } = await context.params;
  return await handleApiV1(request, { endpoint: 'v1.bundles.latest' }, async (ctx) => {
    const { data: project, error: projectError } = await ctx.admin
      .from('projects')
      .select('id,org_id')
      .eq('id', projectId)
      .eq('org_id', ctx.auth.orgId)
      .maybeSingle();
    if (projectError) throw new Error(projectError.message);
    if (!project) return Response.json({ error: 'Project not found' }, { status: 404 });

    const { data: rows, error: latestError } = await ctx.admin
      .from('bundle_versions')
      .select('hash,storage_path,size_bytes,created_at')
      .eq('project_id', projectId)
      .order('created_at', { ascending: false })
      .limit(1);
    if (latestError) throw new Error(latestError.message);
    const latest = rows?.[0];
    if (!latest) return Response.json({ error: 'No bundles found' }, { status: 404 });

    const download = await ctx.admin.storage.from('bundles').download(latest.storage_path);
    if (download.error || !download.data) {
      throw new Error(download.error?.message ?? 'Unable to download bundle');
    }

    await writeAuditEvent(ctx.admin, {
      orgId: ctx.auth.orgId,
      actor: { type: 'api_key', id: ctx.auth.apiKeyId },
      action: 'bundle.download_latest',
      target: { type: 'project', id: projectId },
      ip: ctx.ip,
      userAgent: ctx.userAgent,
      requestId: ctx.requestId,
      details: {
        hash: latest.hash,
        size_bytes: latest.size_bytes ?? null,
        created_at: latest.created_at
      }
    });

    const buf = Buffer.from(await download.data.arrayBuffer());
    return new Response(buf, {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'content-encoding': 'gzip',
        'x-contextos-bundle-hash': latest.hash,
        'x-contextos-bundle-size': String(latest.size_bytes ?? buf.byteLength)
      }
    });
  });
}
