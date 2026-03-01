/**
 * Abuse Scan Job Processor — Scans for abuse signals across orgs.
 * Called by the worker job queue with kind 'abuse.scan'.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import type { WorkerJob } from '@/lib/jobs/queue';
import { scanForAbuse } from '@/lib/domain/admin/abuseScanner';
import { logEvent } from '@/lib/obs/logger';

export interface AbuseScanResult {
  scanned: boolean;
  signalsFound: number;
}

export async function processAbuseScanJob(
  admin: SupabaseClient,
  job: WorkerJob
): Promise<AbuseScanResult> {
  const windowMinutes = Number(
    (job.payload as Record<string, unknown>).window_minutes ?? 60
  );

  try {
    const signals = await scanForAbuse(admin, { windowMinutes });

    logEvent('info', 'abuse_scan_job_complete', {
      job_id: job.id,
      window_minutes: windowMinutes,
      signals_found: signals.length
    });

    return { scanned: true, signalsFound: signals.length };
  } catch (error) {
    logEvent('error', 'abuse_scan_job_failed', {
      job_id: job.id,
      error: error instanceof Error ? error.message : 'unknown'
    });
    throw error;
  }
}
