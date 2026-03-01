import type { SupabaseClient } from '@supabase/supabase-js';
import type { WorkerJob } from '@/lib/jobs/queue';
import { logEvent } from '@/lib/obs/logger';

function toSafeInt(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.max(0, Math.floor(value));
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return Math.max(0, Math.floor(parsed));
  }
  return fallback;
}

async function deleteIds(
  admin: SupabaseClient,
  table: string,
  ids: number[]
): Promise<number> {
  if (ids.length === 0) return 0;
  const { error } = await admin.from(table).delete().in('id', ids);
  if (error) throw new Error(error.message);
  return ids.length;
}

export async function processRetentionPruneJob(
  admin: SupabaseClient,
  job: WorkerJob
): Promise<{
  cutoff_iso: string;
  pruned: Record<string, number>;
}> {
  const payload = (job.payload ?? {}) as Record<string, unknown>;
  const cutoffDays = Math.min(365, Math.max(1, toSafeInt(payload.cutoff_days, 30)));
  const perTableLimit = Math.min(10_000, Math.max(100, toSafeInt(payload.limit, 2000)));

  const cutoff = new Date(Date.now() - cutoffDays * 24 * 60 * 60 * 1000);
  const cutoffIso = cutoff.toISOString();

  const pruned: Record<string, number> = {
    worker_jobs: 0,
    agent_run_progress: 0
  };

  // Prune completed/terminal worker jobs
  {
    const { data, error } = await admin
      .from('worker_jobs')
      .select('id')
      .in('status', ['completed', 'dead_letter', 'canceled'])
      .lt('updated_at', cutoffIso)
      .order('id', { ascending: true })
      .limit(perTableLimit);
    if (error) throw new Error(error.message);

    const ids = (data ?? [])
      .map((row) => Number((row as { id?: unknown }).id ?? 0))
      .filter((id) => Number.isFinite(id) && id > 0);
    pruned.worker_jobs += await deleteIds(admin, 'worker_jobs', ids);
  }

  // Prune old progress rows (high volume)
  {
    const { data, error } = await admin
      .from('agent_run_progress')
      .select('id')
      .lt('updated_at', cutoffIso)
      .order('id', { ascending: true })
      .limit(perTableLimit);
    if (error) throw new Error(error.message);

    const ids = (data ?? [])
      .map((row) => Number((row as { id?: unknown }).id ?? 0))
      .filter((id) => Number.isFinite(id) && id > 0);
    pruned.agent_run_progress += await deleteIds(admin, 'agent_run_progress', ids);
  }

  logEvent('info', 'retention_prune_complete', {
    job_id: job.id,
    cutoff_days: cutoffDays,
    cutoff_iso: cutoffIso,
    pruned
  });

  return { cutoff_iso: cutoffIso, pruned };
}

