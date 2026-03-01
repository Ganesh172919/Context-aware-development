/**
 * Metering Service — Canonical metering for all usage dimensions.
 *
 * Wraps existing usageCost + usageLedger modules and adds metering
 * for plugin executions, workflow dispatch, and runner execution.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  computeUsageLedgerIncrements,
  monthBucketUtc,
  resolveUsagePricing,
  normalizeUsageDimensions,
  type UsageDimensions
} from '@/lib/api/usageCost';
import { applyUsageLedgerIncrements } from '@/lib/api/usageLedger';
import { resolveEntitlements, type PlanName } from '@/lib/api/entitlements';
import { logEvent } from '@/lib/obs/logger';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface MeterEvent {
  orgId: string;
  projectId: string | null;
  apiKeyId: string | null;
  endpoint: string;
  statusCode: number;
  usage: Partial<UsageDimensions>;
  metadata?: Record<string, unknown>;
  idempotencyKey?: string;
  occurredAt?: Date;
}

export interface MeterResult {
  recorded: boolean;
  idempotent: boolean;
  monthBucket: string;
}

// ---------------------------------------------------------------------------
// Core Metering
// ---------------------------------------------------------------------------

/**
 * Record a usage event with idempotency and ledger increments.
 */
export async function meterUsage(
  admin: SupabaseClient,
  event: MeterEvent
): Promise<MeterResult> {
  const now = event.occurredAt ?? new Date();
  const nowIso = now.toISOString();
  const monthBucket = monthBucketUtc(now);
  const normalized = normalizeUsageDimensions(event.usage);

  // Insert usage event (may fail on idempotency key conflict)
  const insertPayload: Record<string, unknown> = {
    org_id: event.orgId,
    project_id: event.projectId,
    api_key_id: event.apiKeyId,
    endpoint: event.endpoint,
    status_code: event.statusCode,
    request_count: normalized.requestCount,
    input_tokens: normalized.inputTokens,
    output_tokens: normalized.outputTokens,
    compute_millis: normalized.computeMillis,
    storage_bytes: normalized.storageBytes,
    plugin_executions: normalized.pluginExecutions,
    metadata: event.metadata ?? {},
    occurred_at: nowIso
  };

  if (event.idempotencyKey) {
    insertPayload.idempotency_key = event.idempotencyKey;
  }

  const { error: insertError } = await admin.from('usage_events_v2').insert(insertPayload);

  // Check for idempotency conflict
  if (insertError) {
    if (insertError.code === '23505' && event.idempotencyKey) {
      return { recorded: false, idempotent: true, monthBucket };
    }
    throw new Error(insertError.message);
  }

  // Apply ledger increments
  try {
    const entitlements = await resolveEntitlements(admin, event.orgId);
    const pricing = resolveUsagePricing(entitlements.plan);
    const increments = computeUsageLedgerIncrements(normalized, pricing);

    await applyUsageLedgerIncrements(admin, {
      orgId: event.orgId,
      monthBucket,
      increments
    });
  } catch (err) {
    // Best-effort: don't fail metering if ledger update fails
    logEvent('warn', 'metering_ledger_failed', {
      org_id: event.orgId,
      endpoint: event.endpoint,
      error: err instanceof Error ? err.message : 'unknown'
    });
  }

  return { recorded: true, idempotent: false, monthBucket };
}

// ---------------------------------------------------------------------------
// Convenience meters for specific domains
// ---------------------------------------------------------------------------

/**
 * Meter a plugin execution event.
 */
export async function meterPluginExecution(
  admin: SupabaseClient,
  orgId: string,
  projectId: string,
  pluginId: string,
  duration: number
): Promise<MeterResult> {
  return meterUsage(admin, {
    orgId,
    projectId,
    apiKeyId: null,
    endpoint: 'plugin.execute',
    statusCode: 200,
    usage: {
      pluginExecutions: 1,
      computeMillis: duration
    },
    metadata: { plugin_id: pluginId },
    idempotencyKey: `plugin:${pluginId}:${Date.now()}`
  });
}

/**
 * Meter a workflow dispatch event.
 */
export async function meterWorkflowDispatch(
  admin: SupabaseClient,
  orgId: string,
  workflowId: number,
  workflowRunId: number
): Promise<MeterResult> {
  return meterUsage(admin, {
    orgId,
    projectId: null,
    apiKeyId: null,
    endpoint: 'workflow.dispatch',
    statusCode: 200,
    usage: { requestCount: 1 },
    metadata: {
      workflow_id: workflowId,
      workflow_run_id: workflowRunId
    },
    idempotencyKey: `workflow:${workflowId}:run:${workflowRunId}`
  });
}

/**
 * Meter a runner execution report.
 */
export async function meterRunnerExecution(
  admin: SupabaseClient,
  orgId: string,
  projectId: string,
  runId: string,
  attempt: number,
  usage: Partial<UsageDimensions>
): Promise<MeterResult> {
  return meterUsage(admin, {
    orgId,
    projectId,
    apiKeyId: null,
    endpoint: 'runner.run.execute',
    statusCode: 200,
    usage,
    metadata: { run_id: runId, attempt },
    idempotencyKey: `runner:${runId}:attempt:${attempt}:report`
  });
}
