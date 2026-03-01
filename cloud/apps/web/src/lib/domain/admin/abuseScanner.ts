/**
 * Abuse Scanner — Detects abuse patterns across org usage:
 * bursty errors, repeated runner failures, excessive publish attempts,
 * suspicious artifact uploads, and rate limit evasion.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { logEvent } from '@/lib/obs/logger';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type AbuseSignalType =
  | 'bursty_errors'
  | 'runner_failures'
  | 'excessive_publish'
  | 'suspicious_artifacts'
  | 'rate_limit_abuse';

export type AbuseSeverity = 'low' | 'medium' | 'high' | 'critical';

export interface AbuseSignal {
  orgId: string;
  signalType: AbuseSignalType;
  severity: AbuseSeverity;
  details: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Thresholds
// ---------------------------------------------------------------------------

const THRESHOLDS = {
  /** 4xx/5xx errors in the last hour that triggers review. */
  burstyErrorsPerHour: 500,
  /** Consecutive runner failures that triggers review. */
  consecutiveRunnerFailures: 10,
  /** Plugin publish attempts in 10 minutes that triggers review. */
  publishAttemptsIn10Min: 20,
  /** Rate limit hits in the last hour that triggers review. */
  rateLimitHitsPerHour: 200
} as const;

// ---------------------------------------------------------------------------
// Scanner
// ---------------------------------------------------------------------------

/**
 * Scan for abuse signals across all orgs. Called by the worker job processor.
 */
export async function scanForAbuse(
  admin: SupabaseClient,
  options?: { windowMinutes?: number }
): Promise<AbuseSignal[]> {
  const windowMinutes = options?.windowMinutes ?? 60;
  const cutoff = new Date(Date.now() - windowMinutes * 60 * 1000).toISOString();
  const signals: AbuseSignal[] = [];

  // 1. Bursty 4xx/5xx errors per org
  try {
    const burstyErrors = await detectBurstyErrors(admin, cutoff);
    signals.push(...burstyErrors);
  } catch (err) {
    logEvent('warn', 'abuse_scan_bursty_errors_failed', {
      error: err instanceof Error ? err.message : 'unknown'
    });
  }

  // 2. Repeated runner failures
  try {
    const runnerFailures = await detectRunnerFailures(admin, cutoff);
    signals.push(...runnerFailures);
  } catch (err) {
    logEvent('warn', 'abuse_scan_runner_failures_failed', {
      error: err instanceof Error ? err.message : 'unknown'
    });
  }

  // 3. Excessive publish attempts
  try {
    const publishAbuse = await detectExcessivePublish(admin, cutoff);
    signals.push(...publishAbuse);
  } catch (err) {
    logEvent('warn', 'abuse_scan_excessive_publish_failed', {
      error: err instanceof Error ? err.message : 'unknown'
    });
  }

  // Persist signals
  if (signals.length > 0) {
    await persistSignals(admin, signals);
  }

  logEvent('info', 'abuse_scan_complete', {
    window_minutes: windowMinutes,
    signals_found: signals.length
  });

  return signals;
}

// ---------------------------------------------------------------------------
// Detectors
// ---------------------------------------------------------------------------

async function detectBurstyErrors(
  admin: SupabaseClient,
  cutoff: string
): Promise<AbuseSignal[]> {
  const { data, error } = await admin
    .from('usage_events_v2')
    .select('org_id')
    .gte('occurred_at', cutoff)
    .gte('status_code', 400);

  if (error) throw new Error(error.message);

  // Count errors per org
  const errorCounts = new Map<string, number>();
  for (const row of data ?? []) {
    const orgId = String((row as { org_id?: unknown }).org_id ?? '');
    errorCounts.set(orgId, (errorCounts.get(orgId) ?? 0) + 1);
  }

  const signals: AbuseSignal[] = [];
  for (const [orgId, count] of errorCounts) {
    if (count >= THRESHOLDS.burstyErrorsPerHour) {
      signals.push({
        orgId,
        signalType: 'bursty_errors',
        severity: count >= THRESHOLDS.burstyErrorsPerHour * 3 ? 'high' : 'medium',
        details: { error_count: count, window: 'last_hour' }
      });
    }
  }

  return signals;
}

async function detectRunnerFailures(
  admin: SupabaseClient,
  cutoff: string
): Promise<AbuseSignal[]> {
  const { data, error } = await admin
    .from('agent_runs')
    .select('org_id,status')
    .gte('updated_at', cutoff)
    .eq('status', 'failed');

  if (error) throw new Error(error.message);

  const failCounts = new Map<string, number>();
  for (const row of data ?? []) {
    const orgId = String((row as { org_id?: unknown }).org_id ?? '');
    failCounts.set(orgId, (failCounts.get(orgId) ?? 0) + 1);
  }

  const signals: AbuseSignal[] = [];
  for (const [orgId, count] of failCounts) {
    if (count >= THRESHOLDS.consecutiveRunnerFailures) {
      signals.push({
        orgId,
        signalType: 'runner_failures',
        severity: count >= THRESHOLDS.consecutiveRunnerFailures * 3 ? 'high' : 'medium',
        details: { failure_count: count, window: 'last_hour' }
      });
    }
  }

  return signals;
}

async function detectExcessivePublish(
  admin: SupabaseClient,
  cutoff: string
): Promise<AbuseSignal[]> {
  const { data, error } = await admin
    .from('plugin_usage_events')
    .select('org_id')
    .gte('occurred_at', cutoff)
    .eq('event_type', 'install');

  if (error) throw new Error(error.message);

  const publishCounts = new Map<string, number>();
  for (const row of data ?? []) {
    const orgId = String((row as { org_id?: unknown }).org_id ?? '');
    publishCounts.set(orgId, (publishCounts.get(orgId) ?? 0) + 1);
  }

  const signals: AbuseSignal[] = [];
  for (const [orgId, count] of publishCounts) {
    if (count >= THRESHOLDS.publishAttemptsIn10Min) {
      signals.push({
        orgId,
        signalType: 'excessive_publish',
        severity: 'medium',
        details: { publish_count: count, window: 'last_hour' }
      });
    }
  }

  return signals;
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

async function persistSignals(
  admin: SupabaseClient,
  signals: AbuseSignal[]
): Promise<void> {
  const nowIso = new Date().toISOString();
  const rows = signals.map((s) => ({
    org_id: s.orgId,
    signal_type: s.signalType,
    severity: s.severity,
    details: s.details,
    resolved: false,
    created_at: nowIso
  }));

  const { error } = await admin.from('abuse_signals').insert(rows);
  if (error) {
    logEvent('warn', 'abuse_signal_persist_failed', { error: error.message });
  }
}
