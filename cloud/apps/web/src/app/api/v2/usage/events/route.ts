export const runtime = 'nodejs';

import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { writeAuditEvent } from '@/lib/api/audit';
import { resolveUsagePricing, computeUsageLedgerIncrements, monthBucketUtc } from '@/lib/api/usageCost';
import { applyUsageLedgerIncrements } from '@/lib/api/usageLedger';
import { handleApiV2 } from '@/lib/api/v2Handler';

const UsageEventIngestBody = z
  .object({
    project_id: z.string().uuid().optional(),
    endpoint: z.string().min(1).max(200),
    status_code: z.number().int().min(100).max(599).default(200),
    request_count: z.number().int().min(1).max(10_000).default(1),
    input_tokens: z.number().int().min(0).max(100_000_000).default(0),
    output_tokens: z.number().int().min(0).max(100_000_000).default(0),
    compute_millis: z.number().int().min(0).max(86_400_000).default(0),
    storage_bytes: z.number().int().min(0).max(1_000_000_000_000).default(0),
    plugin_executions: z.number().int().min(0).max(100_000).default(0),
    metadata: z.record(z.string(), z.unknown()).optional(),
    occurred_at: z.string().datetime({ offset: true }).optional()
  })
  .strict();

const UsageEventsQuery = z
  .object({
    project_id: z.string().uuid().optional(),
    from: z.string().datetime({ offset: true }).optional(),
    to: z.string().datetime({ offset: true }).optional(),
    limit: z.number().int().min(1).max(500).default(100)
  })
  .strict();

async function assertProjectBelongsToOrg(options: {
  admin: SupabaseClient;
  projectId: string;
  orgId: string;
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

export async function GET(request: Request): Promise<Response> {
  return await handleApiV2(request, { endpoint: 'v2.usage.events.list' }, async (ctx) => {
    const url = new URL(request.url);
    const parsed = UsageEventsQuery.safeParse({
      project_id: url.searchParams.get('project_id') ?? undefined,
      from: url.searchParams.get('from') ?? undefined,
      to: url.searchParams.get('to') ?? undefined,
      limit: url.searchParams.get('limit') ? Number(url.searchParams.get('limit')) : undefined
    });
    if (!parsed.success) return Response.json({ error: 'Invalid query' }, { status: 400 });

    let query = ctx.admin
      .from('usage_events_v2')
      .select(
        'id,project_id,endpoint,status_code,request_count,input_tokens,output_tokens,compute_millis,storage_bytes,plugin_executions,metadata,occurred_at,created_at'
      )
      .eq('org_id', ctx.auth.orgId)
      .order('occurred_at', { ascending: false })
      .limit(parsed.data.limit);

    if (parsed.data.project_id) query = query.eq('project_id', parsed.data.project_id);
    if (parsed.data.from) query = query.gte('occurred_at', parsed.data.from);
    if (parsed.data.to) query = query.lte('occurred_at', parsed.data.to);

    const { data, error } = await query;
    if (error) throw new Error(error.message);

    return Response.json({ events: data ?? [] });
  });
}

export async function POST(request: Request): Promise<Response> {
  return await handleApiV2(request, { endpoint: 'v2.usage.events.ingest' }, async (ctx) => {
    const body = await request.json().catch(() => null);
    const parsed = UsageEventIngestBody.safeParse(body);
    if (!parsed.success) {
      return Response.json({ error: 'Invalid request' }, { status: 400 });
    }

    if (parsed.data.project_id) {
      await assertProjectBelongsToOrg({
        admin: ctx.admin,
        projectId: parsed.data.project_id,
        orgId: ctx.auth.orgId
      });
    }

    const occurredAtIso = parsed.data.occurred_at ?? ctx.now.toISOString();

    const { data: inserted, error: insertError } = await ctx.admin
      .from('usage_events_v2')
      .insert({
        org_id: ctx.auth.orgId,
        project_id: parsed.data.project_id ?? null,
        api_key_id: ctx.auth.apiKeyId,
        endpoint: parsed.data.endpoint,
        status_code: parsed.data.status_code,
        request_count: parsed.data.request_count,
        input_tokens: parsed.data.input_tokens,
        output_tokens: parsed.data.output_tokens,
        compute_millis: parsed.data.compute_millis,
        storage_bytes: parsed.data.storage_bytes,
        plugin_executions: parsed.data.plugin_executions,
        metadata: parsed.data.metadata ?? {},
        occurred_at: occurredAtIso
      })
      .select('id,occurred_at')
      .single();
    if (insertError) throw new Error(insertError.message);

    const pricing = resolveUsagePricing(ctx.entitlements.plan);
    const increments = computeUsageLedgerIncrements(
      {
        requestCount: parsed.data.request_count,
        inputTokens: parsed.data.input_tokens,
        outputTokens: parsed.data.output_tokens,
        computeMillis: parsed.data.compute_millis,
        storageBytes: parsed.data.storage_bytes,
        pluginExecutions: parsed.data.plugin_executions
      },
      pricing
    );
    const monthBucket = monthBucketUtc(new Date(occurredAtIso));
    await applyUsageLedgerIncrements(ctx.admin, {
      orgId: ctx.auth.orgId,
      monthBucket,
      increments
    });

    await writeAuditEvent(ctx.admin, {
      orgId: ctx.auth.orgId,
      actor: { type: 'api_key', id: ctx.auth.apiKeyId },
      action: 'usage_event.ingest',
      target: { type: 'usage_event_v2', id: String(inserted.id) },
      ip: ctx.ip,
      userAgent: ctx.userAgent,
      requestId: ctx.requestId,
      details: {
        project_id: parsed.data.project_id ?? null,
        endpoint: parsed.data.endpoint,
        status_code: parsed.data.status_code,
        occurred_at: inserted.occurred_at,
        billing_increments: increments
      }
    });

    return Response.json(
      {
        ok: true,
        id: inserted.id,
        occurred_at: inserted.occurred_at,
        billing_increments: increments
      },
      { status: 201 }
    );
  });
}
