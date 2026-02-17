export const runtime = 'nodejs';

import { z } from 'zod';
import { handleApiV1 } from '@/lib/api/v1Handler';
import { pruneMetricsSnapshots } from '@/lib/api/metering';
import { writeAuditEvent } from '@/lib/api/audit';

const MetricsSnapshotShape = z
  .object({
    schema: z.literal('cad.product_metrics_snapshot'),
    schema_version: z.literal(1),
    captured_at: z.string().min(1)
  })
  .passthrough();

export async function POST(
  request: Request,
  context: { params: Promise<{ projectId: string }> }
): Promise<Response> {
  const { projectId } = await context.params;
  return await handleApiV1(request, { endpoint: 'v1.metrics.upload' }, async (ctx) => {
    const { data: project, error: projectError } = await ctx.admin
      .from('projects')
      .select('id,org_id')
      .eq('id', projectId)
      .eq('org_id', ctx.auth.orgId)
      .maybeSingle();
    if (projectError) throw new Error(projectError.message);
    if (!project) return Response.json({ error: 'Project not found' }, { status: 404 });

    const raw = await request.text().catch(() => '');
    if (Buffer.byteLength(raw, 'utf8') > ctx.entitlements.limits.metricsMaxBytes) {
      return Response.json(
        {
          error: `Metrics snapshot too large (max_bytes=${ctx.entitlements.limits.metricsMaxBytes}).`
        },
        { status: 413 }
      );
    }

    let body: unknown;
    try {
      body = raw.length > 0 ? (JSON.parse(raw) as unknown) : null;
    } catch {
      body = null;
    }

    const parsed = MetricsSnapshotShape.safeParse(body);
    if (!parsed.success)
      return Response.json({ error: 'Invalid metrics snapshot' }, { status: 400 });

    const capturedAtIso = parsed.data.captured_at;
    const { error } = await ctx.admin.from('product_metrics_snapshots').insert({
      project_id: projectId,
      captured_at: capturedAtIso,
      snapshot: parsed.data
    });
    if (error) throw new Error(error.message);

    // Enforce retention (best-effort).
    try {
      await pruneMetricsSnapshots({
        admin: ctx.admin,
        projectId,
        keepDays: ctx.entitlements.limits.metricsRetentionDays
      });
    } catch {
      // Ignore retention enforcement failures; ops can remediate.
    }

    await writeAuditEvent(ctx.admin, {
      orgId: ctx.auth.orgId,
      actor: { type: 'api_key', id: ctx.auth.apiKeyId },
      action: 'metrics.upload',
      target: { type: 'project', id: projectId },
      ip: ctx.ip,
      userAgent: ctx.userAgent,
      requestId: ctx.requestId,
      details: { captured_at: capturedAtIso }
    });

    return Response.json({ ok: true });
  });
}
