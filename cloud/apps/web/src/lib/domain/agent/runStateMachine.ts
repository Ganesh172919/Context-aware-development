/**
 * Agent Run State Machine — Enforces valid status transitions and
 * encapsulates all run-level DB updates in one place.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { logEvent } from '@/lib/obs/logger';

// ---------------------------------------------------------------------------
// Run statuses and valid transitions
// ---------------------------------------------------------------------------

export type RunStatus =
  | 'queued'
  | 'running'
  | 'awaiting_runner'
  | 'completed'
  | 'failed'
  | 'canceled';

const VALID_TRANSITIONS: Record<RunStatus, RunStatus[]> = {
  queued: ['running', 'canceled'],
  running: ['completed', 'failed', 'awaiting_runner', 'queued'], // queued = retry
  awaiting_runner: ['running', 'canceled', 'queued'],
  completed: [], // terminal
  failed: ['queued'], // retry from failed
  canceled: [] // terminal
};

export function isValidTransition(from: RunStatus, to: RunStatus): boolean {
  return VALID_TRANSITIONS[from]?.includes(to) ?? false;
}

export function isTerminalStatus(status: RunStatus): boolean {
  return status === 'completed' || status === 'canceled';
}

// ---------------------------------------------------------------------------
// State machine operations
// ---------------------------------------------------------------------------

export interface TransitionResult {
  ok: boolean;
  previousStatus: RunStatus;
  newStatus: RunStatus;
  error?: string;
}

/**
 * Transition a run to a new status with optimistic locking.
 * Returns success/failure with previous and new status.
 */
export async function transitionRunStatus(
  admin: SupabaseClient,
  runId: string,
  toStatus: RunStatus,
  options?: {
    fromStatuses?: RunStatus[];
    error?: string | null;
    result?: Record<string, unknown>;
    incrementAttempt?: boolean;
  }
): Promise<TransitionResult> {
  const nowIso = new Date().toISOString();

  // Fetch current status
  const { data: current, error: fetchError } = await admin
    .from('agent_runs')
    .select('status,attempts')
    .eq('id', runId)
    .maybeSingle();

  if (fetchError) throw new Error(fetchError.message);
  if (!current) throw new Error(`Run ${runId} not found`);

  const currentStatus = String((current as { status?: unknown }).status ?? 'queued') as RunStatus;

  // Validate transition
  if (!isValidTransition(currentStatus, toStatus)) {
    return {
      ok: false,
      previousStatus: currentStatus,
      newStatus: toStatus,
      error: `Invalid transition: ${currentStatus} → ${toStatus}`
    };
  }

  // Check allowed from-statuses if specified
  const allowedFrom = options?.fromStatuses ?? VALID_TRANSITIONS[toStatus]
    ? Object.entries(VALID_TRANSITIONS)
        .filter(([_, targets]) => targets.includes(toStatus))
        .map(([from]) => from as RunStatus)
    : [];

  if (allowedFrom.length > 0 && !allowedFrom.includes(currentStatus)) {
    return {
      ok: false,
      previousStatus: currentStatus,
      newStatus: toStatus,
      error: `Cannot transition from ${currentStatus} — expected one of: ${allowedFrom.join(', ')}`
    };
  }

  // Build update payload
  const update: Record<string, unknown> = {
    status: toStatus,
    updated_at: nowIso
  };

  if (isTerminalStatus(toStatus) || toStatus === 'failed') {
    update.completed_at = nowIso;
  }
  if (toStatus === 'running') {
    update.started_at = nowIso;
  }
  if (options?.error !== undefined) {
    update.error = options.error;
  }
  if (options?.result) {
    update.result = options.result;
  }
  if (options?.incrementAttempt) {
    update.attempts = Number((current as { attempts?: unknown }).attempts ?? 0) + 1;
  }

  // Optimistic locking update
  const { data: updated, error: updateError } = await admin
    .from('agent_runs')
    .update(update)
    .eq('id', runId)
    .eq('status', currentStatus)
    .select('id')
    .maybeSingle();

  if (updateError) throw new Error(updateError.message);

  if (!updated) {
    return {
      ok: false,
      previousStatus: currentStatus,
      newStatus: toStatus,
      error: 'Concurrent modification — status changed between read and update'
    };
  }

  logEvent('info', 'run_status_transition', {
    run_id: runId,
    from: currentStatus,
    to: toStatus
  });

  return {
    ok: true,
    previousStatus: currentStatus,
    newStatus: toStatus
  };
}
