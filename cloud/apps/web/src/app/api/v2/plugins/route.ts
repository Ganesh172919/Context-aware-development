export const runtime = 'nodejs';

import { z } from 'zod';
import { writeAuditEvent } from '@/lib/api/audit';
import { handleApiV2 } from '@/lib/api/v2Handler';
import { monthBucketUtc } from '@/lib/api/usageCost';

const CreatePluginBody = z
  .object({
    name: z
      .string()
      .min(2)
      .max(80)
      .regex(/^[a-z0-9][a-z0-9-_]{1,79}$/i, 'Expected slug-like plugin name'),
    version: z
      .string()
      .min(1)
      .max(32)
      .regex(/^\d+\.\d+\.\d+(?:[-+][a-z0-9.-]+)?$/i, 'Expected semver-like version'),
    visibility: z.enum(['private', 'public']).default('private'),
    description: z.string().max(500).optional(),
    manifest: z.record(z.string(), z.unknown()).optional()
  })
  .strict();

const ListPluginsQuery = z
  .object({
    visibility: z.enum(['private', 'public', 'all']).default('all'),
    limit: z.number().int().min(1).max(200).default(100)
  })
  .strict();

export async function GET(request: Request): Promise<Response> {
  return await handleApiV2(request, { endpoint: 'v2.plugins.list' }, async (ctx) => {
    const url = new URL(request.url);
    const parsed = ListPluginsQuery.safeParse({
      visibility: url.searchParams.get('visibility') ?? undefined,
      limit: url.searchParams.get('limit') ? Number(url.searchParams.get('limit')) : undefined
    });
    if (!parsed.success) return Response.json({ error: 'Invalid query' }, { status: 400 });

    let query = ctx.admin
      .from('plugins')
      .select('id,org_id,name,version,visibility,description,manifest,status,created_at,updated_at')
      .or(`org_id.eq.${ctx.auth.orgId},visibility.eq.public`)
      .eq('status', 'active')
      .order('created_at', { ascending: false })
      .limit(parsed.data.limit);

    if (parsed.data.visibility === 'private') {
      query = query.eq('org_id', ctx.auth.orgId).eq('visibility', 'private');
    } else if (parsed.data.visibility === 'public') {
      query = query.eq('visibility', 'public');
    }

    const { data, error } = await query;
    if (error) throw new Error(error.message);

    return Response.json({ plugins: data ?? [] });
  });
}

export async function POST(request: Request): Promise<Response> {
  return await handleApiV2(request, { endpoint: 'v2.plugins.publish' }, async (ctx) => {
    const body = await request.json().catch(() => null);
    const parsed = CreatePluginBody.safeParse(body);
    if (!parsed.success) return Response.json({ error: 'Invalid request' }, { status: 400 });

    if (parsed.data.visibility === 'private' && !ctx.entitlements.features.privatePlugins) {
      return Response.json(
        { error: 'Private plugins require a plan with private plugin support.' },
        { status: 402 }
      );
    }
    if (parsed.data.visibility === 'public' && !ctx.entitlements.features.publicPlugins) {
      return Response.json(
        { error: 'Public plugin publishing requires an upgraded plan.' },
        { status: 402 }
      );
    }

    const monthBucket = monthBucketUtc(ctx.now);
    const { count, error: countError } = await ctx.admin
      .from('plugins')
      .select('id', { count: 'exact', head: true })
      .eq('org_id', ctx.auth.orgId)
      .gte('created_at', `${monthBucket}T00:00:00.000Z`);
    if (countError) throw new Error(countError.message);
    if ((count ?? 0) >= ctx.entitlements.limits.pluginPublishMonthly) {
      return Response.json(
        {
          error:
            `Plugin publish monthly limit reached for plan=${ctx.entitlements.plan} ` +
            `(limit=${ctx.entitlements.limits.pluginPublishMonthly}).`
        },
        { status: 402 }
      );
    }

    const { data, error } = await ctx.admin
      .from('plugins')
      .insert({
        org_id: ctx.auth.orgId,
        name: parsed.data.name,
        version: parsed.data.version,
        visibility: parsed.data.visibility,
        description: parsed.data.description ?? '',
        manifest: parsed.data.manifest ?? {},
        status: 'active'
      })
      .select('id,org_id,name,version,visibility,description,manifest,status,created_at,updated_at')
      .single();
    if (error) throw new Error(error.message);

    await writeAuditEvent(ctx.admin, {
      orgId: ctx.auth.orgId,
      actor: { type: 'api_key', id: ctx.auth.apiKeyId },
      action: 'plugin.publish',
      target: { type: 'plugin', id: data.id },
      ip: ctx.ip,
      userAgent: ctx.userAgent,
      requestId: ctx.requestId,
      details: {
        name: data.name,
        version: data.version,
        visibility: data.visibility
      }
    });

    return Response.json({ plugin: data }, { status: 201 });
  });
}
