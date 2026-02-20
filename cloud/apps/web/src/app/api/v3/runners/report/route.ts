export const runtime = 'nodejs';

import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createAdminClient } from '@/lib/supabase/admin';
import { resolveRequestContext } from '@/lib/api/requestContext';
import { requireRunnerAuth } from '@/lib/api/runnerAuth';
import { writeAuditEvent } from '@/lib/api/audit';
import {
  computeUsageLedgerIncrements,
  monthBucketUtc,
  resolveUsagePricing,
  normalizeUsageDimensions
} from '@/lib/api/usageCost';
import { applyUsageLedgerIncrements } from '@/lib/api/usageLedger';
import { resolveEntitlements } from '@/lib/api/entitlements';
import { logEvent } from '@/lib/obs/logger';

const UsageDimsSchema = z
  .object({
    requestCount: z.number().int().min(0).max(1_000_000).optional(),
    inputTokens: z.number().int().min(0).max(1_000_000_000).optional(),
    outputTokens: z.number().int().min(0).max(1_000_000_000).optional(),
    computeMillis: z.number().int().min(0).max(86_400_000).optional(),
    storageBytes: z.number().int().min(0).max(10_000_000_000_000).optional(),
    pluginExecutions: z.number().int().min(0).max(1_000_000).optional()
  })
  .strict();

const BodySchema = z
  .object({
    assignment_id: z.number().int().min(1),
    run_id: z.string().uuid(),
    attempt: z.number().int().min(1).max(20).default(1),
    status: z.enum(['completed', 'failed']),
    local_run_id: z.string().uuid().optional(),
    error: z.string().max(8000).optional(),
    result: z.record(z.string(), z.unknown()).optional(),
    patch_diff: z.string().max(2_000_000).optional(),
    evidence: z.record(z.string(), z.unknown()).optional(),
    usage: UsageDimsSchema.optional(),
    applied_to_project: z.boolean().optional(),
    apply_error: z.string().max(8000).optional()
  })
  .strict();

function sha256Hex(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

function errorStatusForMessage(message: string): number {
  const normalized = message.trim().toLowerCase();
  if (normalized === 'unauthorized') return 401;
  if (normalized.startsWith('missing authorization')) return 401;
  if (normalized.startsWith('invalid request')) return 400;
  if (normalized.startsWith('run assignment not found')) return 404;
  return 500;
}

function toBuffer(text: string): Buffer {
  return Buffer.from(text, 'utf8');
}

async function loadAssignment(options: {
  admin: SupabaseClient;
  assignmentId: number;
  runId: string;
  runnerId: string;
}): Promise<{
  id: number;
  org_id: string;
  project_id: string;
  run_id: string;
  runner_id: string | null;
  status: string;
  attempt: number;
  payload: Record<string, unknown>;
} | null> {
  const { data, error } = await options.admin
    .from('run_assignments')
    .select('id,org_id,project_id,run_id,runner_id,status,attempt,payload')
    .eq('id', options.assignmentId)
    .eq('run_id', options.runId)
    .eq('runner_id', options.runnerId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as any) ?? null;
}

async function uploadArtifact(options: {
  admin: ReturnType<typeof createAdminClient>;
  orgId: string;
  projectId: string;
  runId: string;
  attempt: number;
  kind: 'patch.diff' | 'evidence.json';
  contentType: string;
  raw: Buffer;
}): Promise<{ path: string; sha256: string; size_bytes: number }> {
  const sha = sha256Hex(options.raw);
  const gz = gzipSync(options.raw);
  const storagePath = `${options.orgId}/${options.projectId}/${options.runId}/attempt-${options.attempt}/${options.kind}.gz`;

  const upload = await options.admin.storage.from('run-artifacts').upload(storagePath, gz, {
    contentType: options.contentType,
    upsert: false
  });
  if (upload.error && upload.error.message && upload.error.message.includes('already exists')) {
    // idempotent
  } else if (upload.error) {
    throw new Error(upload.error.message);
  }

  await options.admin.from('run_artifacts').upsert(
    {
      org_id: options.orgId,
      project_id: options.projectId,
      run_id: options.runId,
      attempt: options.attempt,
      kind: options.kind,
      storage_path: storagePath,
      sha256: sha,
      size_bytes: options.raw.byteLength
    },
    { onConflict: 'run_id,attempt,kind' }
  );

  return { path: storagePath, sha256: sha, size_bytes: options.raw.byteLength };
}

export async function POST(request: Request): Promise<Response> {
  const req = resolveRequestContext(request);
  const admin = createAdminClient();

  try {
    const runnerAuth = await requireRunnerAuth(request, { admin });
    const body = await request.json().catch(() => null);
    const parsed = BodySchema.safeParse(body);
    if (!parsed.success) {
      return Response.json(
        { error: 'Invalid request', request_id: req.requestId },
        { status: 400, headers: { 'x-request-id': req.requestId } }
      );
    }

    const assignment = await loadAssignment({
      admin,
      assignmentId: parsed.data.assignment_id,
      runId: parsed.data.run_id,
      runnerId: runnerAuth.runnerId
    });
    if (!assignment) {
      return Response.json(
        { error: 'Run assignment not found', request_id: req.requestId },
        { status: 404, headers: { 'x-request-id': req.requestId } }
      );
    }
    if (assignment.org_id !== runnerAuth.orgId) throw new Error('Unauthorized');
    if (assignment.status !== 'claimed' && assignment.status !== 'queued') {
      return Response.json(
        {
          ok: true,
          run_id: parsed.data.run_id,
          status: parsed.data.status,
          idempotent: true
        },
        { status: 200, headers: { 'x-request-id': req.requestId } }
      );
    }

    const nowIso = new Date().toISOString();
    const attempt = Math.max(1, parsed.data.attempt);

    const artifacts: Record<string, unknown> = {};
    if (parsed.data.patch_diff) {
      artifacts.patch_diff = await uploadArtifact({
        admin,
        orgId: assignment.org_id,
        projectId: assignment.project_id,
        runId: assignment.run_id,
        attempt,
        kind: 'patch.diff',
        contentType: 'text/plain',
        raw: toBuffer(parsed.data.patch_diff)
      });
    }
    if (parsed.data.evidence) {
      artifacts.evidence = await uploadArtifact({
        admin,
        orgId: assignment.org_id,
        projectId: assignment.project_id,
        runId: assignment.run_id,
        attempt,
        kind: 'evidence.json',
        contentType: 'application/json',
        raw: toBuffer(JSON.stringify(parsed.data.evidence))
      });
    }

    const nextStatus = parsed.data.status;
    const nextError =
      nextStatus === 'failed' ? parsed.data.error?.trim() || 'Runner execution failed' : null;

    // Mark all tasks completed/failed (best-effort).
    const taskStatus = nextStatus === 'completed' ? 'completed' : 'failed';
    await admin
      .from('agent_run_tasks')
      .update({
        status: taskStatus,
        output: {
          status: nextStatus,
          ...(Object.keys(artifacts).length > 0 ? { artifacts } : {}),
          ...(nextError ? { error: nextError } : {})
        },
        completed_at: nowIso,
        updated_at: nowIso
      })
      .eq('run_id', assignment.run_id)
      .in('status', ['queued', 'running']);

    await admin
      .from('agent_runs')
      .update({
        status: nextStatus,
        completed_at: nowIso,
        updated_at: nowIso,
        ...(nextError ? { error: nextError } : { error: null }),
        result: {
          local_run_id: parsed.data.local_run_id ?? null,
          runner_id: runnerAuth.runnerId,
          attempt,
          applied_to_project: parsed.data.applied_to_project ?? null,
          apply_error: parsed.data.apply_error ?? null,
          ...(parsed.data.result ? { result: parsed.data.result } : {}),
          ...(Object.keys(artifacts).length > 0 ? { artifacts } : {})
        }
      })
      .eq('id', assignment.run_id)
      .eq('org_id', assignment.org_id);

    await admin
      .from('run_assignments')
      .update({
        status: nextStatus,
        completed_at: nowIso,
        updated_at: nowIso,
        ...(nextError ? { last_error: nextError } : { last_error: null })
      })
      .eq('id', assignment.id)
      .eq('runner_id', runnerAuth.runnerId);

    // Meter usage for runner execution (idempotent).
    try {
      const entitlements = await resolveEntitlements(admin, assignment.org_id);
      const pricing = resolveUsagePricing(entitlements.plan);
      const normalized = normalizeUsageDimensions(parsed.data.usage ?? {});
      const increments = computeUsageLedgerIncrements(normalized, pricing);
      const monthBucket = monthBucketUtc(new Date(nowIso));
      const idempotencyKey = `runner:${assignment.run_id}:attempt:${String(attempt)}:report`;

      const insert = await admin.from('usage_events_v2').insert({
        org_id: assignment.org_id,
        project_id: assignment.project_id,
        api_key_id: null,
        endpoint: 'runner.run.execute',
        status_code: nextStatus === 'completed' ? 200 : 500,
        request_count: normalized.requestCount,
        input_tokens: normalized.inputTokens,
        output_tokens: normalized.outputTokens,
        compute_millis: normalized.computeMillis,
        storage_bytes: normalized.storageBytes,
        plugin_executions: normalized.pluginExecutions,
        idempotency_key: idempotencyKey,
        metadata: {
          run_id: assignment.run_id,
          assignment_id: assignment.id,
          runner_id: runnerAuth.runnerId,
          attempt,
          status: nextStatus
        },
        occurred_at: nowIso
      });

      if (!insert.error) {
        await applyUsageLedgerIncrements(admin, {
          orgId: assignment.org_id,
          monthBucket,
          increments
        });
      }
    } catch {
      // Best-effort; runner reporting must not fail on metering.
    }

    await writeAuditEvent(admin, {
      orgId: assignment.org_id,
      actor: { type: 'user', id: 'system.runner' },
      action: nextStatus === 'completed' ? 'runner.run.completed' : 'runner.run.failed',
      target: { type: 'agent_run', id: assignment.run_id },
      ip: req.ip,
      userAgent: req.userAgent,
      requestId: req.requestId,
      details: {
        runner_id: runnerAuth.runnerId,
        assignment_id: assignment.id,
        attempt,
        ...(nextError ? { error: nextError } : {}),
        artifacts
      }
    });

    logEvent('info', 'runner_report', {
      request_id: req.requestId,
      runner_id: runnerAuth.runnerId,
      run_id: assignment.run_id,
      status: nextStatus
    });

    return Response.json(
      { ok: true, run_id: assignment.run_id, status: nextStatus },
      { headers: { 'x-request-id': req.requestId } }
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    const statusCode = errorStatusForMessage(message);
    return Response.json(
      { error: message, request_id: req.requestId },
      { status: statusCode, headers: { 'x-request-id': req.requestId } }
    );
  }
}
