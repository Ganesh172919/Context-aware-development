export const runtime = 'nodejs';

import { z } from 'zod';
import { handleApiV1 } from '@/lib/api/v1Handler';
import { writeAuditEvent } from '@/lib/api/audit';

const CreateProjectBody = z.object({ name: z.string().min(1).max(120) }).strict();

export async function GET(request: Request): Promise<Response> {
  return await handleApiV1(
    request,
    { endpoint: 'v1.projects.list', allowSessionAuth: true },
    async (ctx) => {
      const { data, error } = await ctx.admin
        .from('projects')
        .select('id,name,created_at')
        .eq('org_id', ctx.auth.orgId)
        .order('created_at', { ascending: false });
      if (error) throw new Error(error.message);
      return Response.json({ projects: data ?? [] });
    }
  );
}

export async function POST(request: Request): Promise<Response> {
  return await handleApiV1(
    request,
    { endpoint: 'v1.projects.create', allowSessionAuth: true },
    async (ctx) => {
      const body = await request.json().catch(() => null);
      const parsed = CreateProjectBody.safeParse(body);
      if (!parsed.success) {
        return Response.json({ error: 'Invalid request' }, { status: 400 });
      }

      const { count, error: countError } = await ctx.admin
        .from('projects')
        .select('*', { count: 'exact', head: true })
        .eq('org_id', ctx.auth.orgId);
      if (countError) throw new Error(countError.message);

      const limit = ctx.entitlements.limits.projects;
      if ((count ?? 0) >= limit) {
        return Response.json(
          { error: `Project limit reached for plan=${ctx.entitlements.plan} (limit=${limit}).` },
          { status: 402 }
        );
      }

      const { data, error } = await ctx.admin
        .from('projects')
        .insert({ org_id: ctx.auth.orgId, name: parsed.data.name })
        .select('id,name,created_at')
        .single();
      if (error) throw new Error(error.message);

      await writeAuditEvent(ctx.admin, {
        orgId: ctx.auth.orgId,
        actor:
          ctx.auth.authSource === 'session'
            ? { type: 'user', id: ctx.auth.userId ?? ctx.auth.apiKeyId }
            : { type: 'api_key', id: ctx.auth.apiKeyId },
        action: 'project.create',
        target: { type: 'project', id: data.id },
        ip: ctx.ip,
        userAgent: ctx.userAgent,
        requestId: ctx.requestId,
        details: {
          name: data.name,
          auth_source: ctx.auth.authSource
        }
      });

      return Response.json(data, { status: 201 });
    }
  );
}
