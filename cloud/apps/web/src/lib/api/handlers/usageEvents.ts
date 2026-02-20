import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { writeAuditEvent } from '@/lib/api/audit';
import {
  resolveUsagePricing,
  computeUsageLedgerIncrements,
  monthBucketUtc
} from '@/lib/api/usageCost';
import { applyUsageLedgerIncrements } from '@/lib/api/usageLedger';
import { handleApiV2, type ApiV2AuthedContext } from '@/lib/api/v2Handler';
import { handleApiV3 } from '@/lib/api/v3Handler';

export type UsageEventsApiVersion = 'v2' | 'v3';

const USAGE_EVENT_SELECT =
  'id,project_id,endpoint,status_code,request_count,input_tokens,output_tokens,compute_millis,storage_bytes,plugin_executions,metadata,occurred_at,created_at,idempotency_key' as const;

type UsageEventRow = {
  id: number;
  project_id: string | null;
  endpoint: string;
  status_code: number;
  request_count: number;
  input_tokens: number;
  output_tokens: number;
  compute_millis: number;
  storage_bytes: number;
  plugin_executions: number;
  metadata: Record<string, unknown>;
  occurred_at: string;
  created_at: string;
  idempotency_key: string | null;
};

const UsageEventIngestBody = z
  .object({
    project_id: z.string().uuid().optional(),
    endpoint: z.string().min(1).max(200),
    idempotency_key: z.string().trim().min(1).max(160).optional(),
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

function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' && code === '23505';
}

function usagePayloadMatches(
  existing: UsageEventRow,
  incoming: z.infer<typeof UsageEventIngestBody>
): boolean {
  return (
    existing.project_id === (incoming.project_id ?? null) &&
    existing.endpoint === incoming.endpoint &&
    existing.status_code === incoming.status_code &&
    existing.request_count === incoming.request_count &&
    existing.input_tokens === incoming.input_tokens &&
    existing.output_tokens === incoming.output_tokens &&
    existing.compute_millis === incoming.compute_millis &&
    existing.storage_bytes === incoming.storage_bytes &&
    existing.plugin_executions === incoming.plugin_executions
  );
}

function usageEventToLedgerInput(event: UsageEventRow): {
  requestCount: number;
  inputTokens: number;
  outputTokens: number;
  computeMillis: number;
  storageBytes: number;
  pluginExecutions: number;
} {
  return {
    requestCount: event.request_count,
    inputTokens: event.input_tokens,
    outputTokens: event.output_tokens,
    computeMillis: event.compute_millis,
    storageBytes: event.storage_bytes,
    pluginExecutions: event.plugin_executions
  };
}

async function readExistingUsageEventByIdempotencyKey(options: {
  admin: SupabaseClient;
  orgId: string;
  idempotencyKey: string;
}): Promise<UsageEventRow | null> {
  const { data, error } = await options.admin
    .from('usage_events_v2')
    .select(USAGE_EVENT_SELECT)
    .eq('org_id', options.orgId)
    .eq('idempotency_key', options.idempotencyKey)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as UsageEventRow | null) ?? null;
}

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

async function handleVersionedAuthedRequest(
  request: Request,
  options: {
    apiVersion: UsageEventsApiVersion;
    endpoint: string;
  },
  handler: (ctx: ApiV2AuthedContext) => Promise<Response>
): Promise<Response> {
  if (options.apiVersion === 'v3') {
    return await handleApiV3(request, { endpoint: options.endpoint }, handler);
  }
  return await handleApiV2(request, { endpoint: options.endpoint }, handler);
}

export async function listUsageEvents(
  request: Request,
  options: { apiVersion: UsageEventsApiVersion }
): Promise<Response> {
  return await handleVersionedAuthedRequest(
    request,
    { apiVersion: options.apiVersion, endpoint: `${options.apiVersion}.usage.events.list` },
    async (ctx) => {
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
        .select(USAGE_EVENT_SELECT)
        .eq('org_id', ctx.auth.orgId)
        .order('occurred_at', { ascending: false })
        .limit(parsed.data.limit);

      if (parsed.data.project_id) query = query.eq('project_id', parsed.data.project_id);
      if (parsed.data.from) query = query.gte('occurred_at', parsed.data.from);
      if (parsed.data.to) query = query.lte('occurred_at', parsed.data.to);

      const { data, error } = await query;
      if (error) throw new Error(error.message);

      return Response.json({ events: data ?? [] });
    }
  );
}

export async function ingestUsageEvent(
  request: Request,
  options: { apiVersion: UsageEventsApiVersion }
): Promise<Response> {
  return await handleVersionedAuthedRequest(
    request,
    { apiVersion: options.apiVersion, endpoint: `${options.apiVersion}.usage.events.ingest` },
    async (ctx) => {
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

      const idempotencyKey = parsed.data.idempotency_key?.trim() || null;

      if (idempotencyKey) {
        const existing = await readExistingUsageEventByIdempotencyKey({
          admin: ctx.admin,
          orgId: ctx.auth.orgId,
          idempotencyKey
        });
        if (existing) {
          if (!usagePayloadMatches(existing, parsed.data)) {
            return Response.json(
              { error: 'idempotency_key already used with a different event payload.' },
              { status: 409 }
            );
          }

          const pricing = resolveUsagePricing(ctx.entitlements.plan);
          const existingIncrements = computeUsageLedgerIncrements(
            usageEventToLedgerInput(existing),
            pricing
          );
          return Response.json(
            {
              ok: true,
              id: existing.id,
              occurred_at: existing.occurred_at,
              billing_increments: existingIncrements,
              idempotent: true
            },
            { status: 200 }
          );
        }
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
          idempotency_key: idempotencyKey,
          metadata: parsed.data.metadata ?? {},
          occurred_at: occurredAtIso
        })
        .select('id,occurred_at')
        .single();
      if (insertError) {
        if (idempotencyKey && isUniqueViolation(insertError)) {
          const existing = await readExistingUsageEventByIdempotencyKey({
            admin: ctx.admin,
            orgId: ctx.auth.orgId,
            idempotencyKey
          });
          if (existing && usagePayloadMatches(existing, parsed.data)) {
            const pricing = resolveUsagePricing(ctx.entitlements.plan);
            const existingIncrements = computeUsageLedgerIncrements(
              usageEventToLedgerInput(existing),
              pricing
            );
            return Response.json(
              {
                ok: true,
                id: existing.id,
                occurred_at: existing.occurred_at,
                billing_increments: existingIncrements,
                idempotent: true
              },
              { status: 200 }
            );
          }
          return Response.json(
            { error: 'idempotency_key already used with a different event payload.' },
            { status: 409 }
          );
        }
        throw new Error(insertError.message);
      }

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
          billing_increments: increments,
          idempotent: false
        },
        { status: 201 }
      );
    }
  );
}
