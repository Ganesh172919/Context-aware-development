export const runtime = 'nodejs';

import { z } from 'zod';
import { writeAuditEvent } from '@/lib/api/audit';
import { handleApiV2 } from '@/lib/api/v2Handler';

const InstallPluginBody = z
  .object({
    project_id: z.string().uuid()
  })
  .strict();

export async function POST(
  request: Request,
  context: { params: Promise<{ pluginId: string }> }
): Promise<Response> {
  const { pluginId } = await context.params;
  return await handleApiV2(request, { endpoint: 'v2.plugins.install' }, async (ctx) => {
    const body = await request.json().catch(() => null);
    const parsed = InstallPluginBody.safeParse(body);
    if (!parsed.success) return Response.json({ error: 'Invalid request' }, { status: 400 });

    const [{ data: plugin, error: pluginError }, { data: project, error: projectError }] =
      await Promise.all([
        ctx.admin
          .from('plugins')
          .select('id,org_id,visibility,status')
          .eq('id', pluginId)
          .maybeSingle(),
        ctx.admin
          .from('projects')
          .select('id,org_id')
          .eq('id', parsed.data.project_id)
          .eq('org_id', ctx.auth.orgId)
          .maybeSingle()
      ]);
    if (pluginError) throw new Error(pluginError.message);
    if (projectError) throw new Error(projectError.message);
    if (!project) return Response.json({ error: 'Project not found' }, { status: 404 });
    if (!plugin || plugin.status !== 'active') {
      return Response.json({ error: 'Plugin not found' }, { status: 404 });
    }
    const visibleToOrg =
      plugin.visibility === 'public' || String(plugin.org_id) === String(ctx.auth.orgId);
    if (!visibleToOrg)
      return Response.json({ error: 'Plugin not visible to org' }, { status: 404 });

    const { data, error } = await ctx.admin
      .from('plugin_installs')
      .upsert(
        {
          org_id: ctx.auth.orgId,
          plugin_id: pluginId,
          project_id: parsed.data.project_id,
          installed_by_api_key_id: ctx.auth.apiKeyId,
          installed_at: ctx.now.toISOString()
        },
        { onConflict: 'org_id,plugin_id,project_id' }
      )
      .select('id,installed_at')
      .single();
    if (error) throw new Error(error.message);

    await writeAuditEvent(ctx.admin, {
      orgId: ctx.auth.orgId,
      actor: { type: 'api_key', id: ctx.auth.apiKeyId },
      action: 'plugin.install',
      target: { type: 'plugin', id: pluginId },
      ip: ctx.ip,
      userAgent: ctx.userAgent,
      requestId: ctx.requestId,
      details: {
        project_id: parsed.data.project_id,
        install_id: data.id,
        installed_at: data.installed_at
      }
    });

    return Response.json({ ok: true, install_id: data.id, installed_at: data.installed_at });
  });
}
