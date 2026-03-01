import type { SupabaseClient } from '@supabase/supabase-js';

export type WorkerJobKind =
  | 'agent.run.execute'
  | 'workflow.dispatch'
  | 'abuse.scan'
  | 'usage.overage_alerts'
  | 'billing.dunning_scan'
  | 'billing.stripe_usage_report'
  | 'maintenance.retention_prune';
export type WorkerJobStatus =
  | 'queued'
  | 'running'
  | 'retryable'
  | 'completed'
  | 'dead_letter'
  | 'canceled';

export type WorkerJob = {
  id: number;
  org_id: string | null;
  kind: WorkerJobKind;
  status: WorkerJobStatus;
  priority: number;
  available_at: string;
  attempts: number;
  max_attempts: number;
  payload: Record<string, unknown>;
  dedupe_key: string | null;
  locked_by: string | null;
  locked_at: string | null;
  completed_at: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
};

const JOB_SELECT =
  'id,org_id,kind,status,priority,available_at,attempts,max_attempts,payload,dedupe_key,locked_by,locked_at,completed_at,last_error,created_at,updated_at' as const;
const ACTIVE_DEDUPE_STATUSES: WorkerJobStatus[] = ['queued', 'running', 'retryable'];

function asWorkerJob(row: unknown): WorkerJob {
  const input = (row ?? {}) as Record<string, unknown>;
  return {
    id: Number(input.id ?? 0),
    org_id: input.org_id ? String(input.org_id) : null,
    kind: String(input.kind) as WorkerJobKind,
    status: String(input.status) as WorkerJobStatus,
    priority: Number(input.priority ?? 0),
    available_at: String(input.available_at),
    attempts: Number(input.attempts ?? 0),
    max_attempts: Number(input.max_attempts ?? 0),
    payload:
      input.payload && typeof input.payload === 'object'
        ? (input.payload as Record<string, unknown>)
        : {},
    dedupe_key: input.dedupe_key ? String(input.dedupe_key) : null,
    locked_by: input.locked_by ? String(input.locked_by) : null,
    locked_at: input.locked_at ? String(input.locked_at) : null,
    completed_at: input.completed_at ? String(input.completed_at) : null,
    last_error: input.last_error ? String(input.last_error) : null,
    created_at: String(input.created_at),
    updated_at: String(input.updated_at)
  };
}

export function calculateJobRetryDelaySeconds(attempt: number): number {
  // Exponential backoff with cap at 10 minutes.
  const safeAttempt = Math.max(1, Math.floor(attempt));
  const delay = 15 * 2 ** (safeAttempt - 1);
  return Math.min(delay, 600);
}

export async function enqueueWorkerJob(
  admin: SupabaseClient,
  options: {
    kind: WorkerJobKind;
    payload: Record<string, unknown>;
    orgId?: string | null;
    priority?: number;
    maxAttempts?: number;
    availableAt?: Date;
    dedupeKey?: string;
  }
): Promise<WorkerJob> {
  if (options.dedupeKey && options.dedupeKey.trim().length > 0) {
    const { data: existing, error: existingError } = await admin
      .from('worker_jobs')
      .select(JOB_SELECT)
      .eq('kind', options.kind)
      .eq('dedupe_key', options.dedupeKey.trim())
      .in('status', ACTIVE_DEDUPE_STATUSES)
      .order('id', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (existingError) throw new Error(existingError.message);
    if (existing) return asWorkerJob(existing);
  }

  const { data, error } = await admin
    .from('worker_jobs')
    .insert({
      org_id: options.orgId ?? null,
      kind: options.kind,
      status: 'queued',
      priority: options.priority ?? 100,
      available_at: (options.availableAt ?? new Date()).toISOString(),
      attempts: 0,
      max_attempts: options.maxAttempts ?? 3,
      payload: options.payload,
      dedupe_key: options.dedupeKey?.trim() || null
    })
    .select(JOB_SELECT)
    .single();
  if (error) throw new Error(error.message);
  return asWorkerJob(data);
}

export async function claimWorkerJobs(
  admin: SupabaseClient,
  options: {
    workerId: string;
    limit: number;
    kinds?: WorkerJobKind[];
  }
): Promise<WorkerJob[]> {
  const { data, error } = await admin.rpc('claim_worker_jobs', {
    p_kinds: options.kinds ?? null,
    p_limit: options.limit,
    p_worker_id: options.workerId
  });
  if (error) throw new Error(error.message);
  return Array.isArray(data) ? data.map((row) => asWorkerJob(row)) : [];
}

export async function markWorkerJobCompleted(admin: SupabaseClient, jobId: number): Promise<void> {
  const nowIso = new Date().toISOString();
  const { error } = await admin
    .from('worker_jobs')
    .update({
      status: 'completed',
      completed_at: nowIso,
      updated_at: nowIso,
      last_error: null
    })
    .eq('id', jobId)
    .eq('status', 'running');
  if (error) throw new Error(error.message);
}

export async function markWorkerJobRetryable(
  admin: SupabaseClient,
  options: {
    jobId: number;
    attempt: number;
    reason: string;
  }
): Promise<void> {
  const delaySeconds = calculateJobRetryDelaySeconds(options.attempt);
  const now = new Date();
  const availableAt = new Date(now.getTime() + delaySeconds * 1000).toISOString();
  const { error } = await admin
    .from('worker_jobs')
    .update({
      status: 'retryable',
      available_at: availableAt,
      last_error: options.reason.slice(0, 4000),
      locked_at: null,
      locked_by: null,
      updated_at: now.toISOString()
    })
    .eq('id', options.jobId)
    .eq('status', 'running');
  if (error) throw new Error(error.message);
}

export async function markWorkerJobDeadLetter(
  admin: SupabaseClient,
  options: {
    jobId: number;
    reason: string;
  }
): Promise<void> {
  const nowIso = new Date().toISOString();
  const { error } = await admin
    .from('worker_jobs')
    .update({
      status: 'dead_letter',
      completed_at: nowIso,
      last_error: options.reason.slice(0, 4000),
      updated_at: nowIso
    })
    .eq('id', options.jobId)
    .eq('status', 'running');
  if (error) throw new Error(error.message);
}
