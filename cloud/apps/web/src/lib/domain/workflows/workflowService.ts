/**
 * Workflow Service — Manage workflow definitions, evaluate cron triggers,
 * and dispatch runner assignments for automated workflows.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { enqueueWorkerJob } from '@/lib/jobs/queue';
import { logEvent } from '@/lib/obs/logger';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type TriggerType = 'cron' | 'webhook' | 'bundle_push' | 'metric_upload' | 'manual';
export type ActionType = 'agent_run' | 'plugin_execute' | 'webhook_call';

export interface WorkflowDefinition {
  id: number;
  orgId: string;
  projectId: string | null;
  name: string;
  description: string;
  enabled: boolean;
  triggerType: TriggerType;
  triggerConfig: Record<string, unknown>;
  actionType: ActionType;
  actionConfig: Record<string, unknown>;
}

export interface WorkflowRun {
  id: number;
  orgId: string;
  workflowId: number;
  status: string;
  triggerData: Record<string, unknown>;
  linkedRunId: string | null;
  error: string | null;
  dedupeKey: string | null;
}

// ---------------------------------------------------------------------------
// CRUD
// ---------------------------------------------------------------------------

export async function listWorkflows(
  admin: SupabaseClient,
  orgId: string,
  projectId?: string
): Promise<WorkflowDefinition[]> {
  let query = admin
    .from('workflow_definitions')
    .select('id,org_id,project_id,name,description,enabled,trigger_type,trigger_config,action_type,action_config')
    .eq('org_id', orgId)
    .order('created_at', { ascending: false });

  if (projectId) query = query.eq('project_id', projectId);

  const { data, error } = await query;
  if (error) throw new Error(error.message);

  return (data ?? []).map(rowToDefinition);
}

export async function createWorkflow(
  admin: SupabaseClient,
  input: {
    orgId: string;
    projectId?: string;
    name: string;
    description?: string;
    triggerType: TriggerType;
    triggerConfig: Record<string, unknown>;
    actionType: ActionType;
    actionConfig: Record<string, unknown>;
  }
): Promise<WorkflowDefinition> {
  const nowIso = new Date().toISOString();

  const { data, error } = await admin
    .from('workflow_definitions')
    .insert({
      org_id: input.orgId,
      project_id: input.projectId ?? null,
      name: input.name,
      description: input.description ?? '',
      enabled: true,
      trigger_type: input.triggerType,
      trigger_config: input.triggerConfig,
      action_type: input.actionType,
      action_config: input.actionConfig,
      created_at: nowIso,
      updated_at: nowIso
    })
    .select('id,org_id,project_id,name,description,enabled,trigger_type,trigger_config,action_type,action_config')
    .single();

  if (error) throw new Error(error.message);
  return rowToDefinition(data);
}

export async function toggleWorkflow(
  admin: SupabaseClient,
  workflowId: number,
  orgId: string,
  enabled: boolean
): Promise<void> {
  const { error } = await admin
    .from('workflow_definitions')
    .update({ enabled, updated_at: new Date().toISOString() })
    .eq('id', workflowId)
    .eq('org_id', orgId);

  if (error) throw new Error(error.message);
}

// ---------------------------------------------------------------------------
// Workflow Dispatch
// ---------------------------------------------------------------------------

/**
 * Dispatch a workflow: create a workflow_run record and enqueue a worker job.
 */
export async function dispatchWorkflow(
  admin: SupabaseClient,
  workflow: WorkflowDefinition,
  triggerData: Record<string, unknown>,
  options?: { dedupeKey?: string }
): Promise<WorkflowRun> {
  const nowIso = new Date().toISOString();
  const dedupeKey = options?.dedupeKey?.trim() || null;

  type WorkflowRunRow = {
    id: number;
    org_id: string;
    workflow_id: number;
    status: string;
    trigger_data: Record<string, unknown>;
    linked_run_id: string | null;
    error: string | null;
    dedupe_key: string | null;
  };

  let run: WorkflowRunRow | null = null;

  const insert = await admin
    .from('workflow_runs')
    .insert({
      org_id: workflow.orgId,
      workflow_id: workflow.id,
      status: 'queued',
      trigger_data: triggerData,
      dedupe_key: dedupeKey,
      created_at: nowIso,
      updated_at: nowIso
    })
    .select('id,org_id,workflow_id,status,trigger_data,linked_run_id,error,dedupe_key')
    .single();

  if (insert.error && insert.error.code === '23505' && dedupeKey) {
    const { data: existing, error: existingError } = await admin
      .from('workflow_runs')
      .select('id,org_id,workflow_id,status,trigger_data,linked_run_id,error,dedupe_key')
      .eq('workflow_id', workflow.id)
      .eq('dedupe_key', dedupeKey)
      .maybeSingle();
    if (existingError) throw new Error(existingError.message);
    run = existing as WorkflowRunRow | null;
  } else if (insert.error) {
    throw new Error(insert.error.message);
  } else {
    run = insert.data as WorkflowRunRow;
  }

  if (!run) throw new Error('Failed to create or resolve workflow run');

  // Enqueue worker job for workflow execution
  await enqueueWorkerJob(admin, {
    kind: 'workflow.dispatch',
    orgId: workflow.orgId,
    payload: {
      workflow_run_id: run.id,
      workflow_id: workflow.id,
      org_id: workflow.orgId,
      project_id: workflow.projectId,
      action_type: workflow.actionType,
      action_config: workflow.actionConfig,
      trigger_data: triggerData
    },
    priority: 150,
    maxAttempts: 3,
    dedupeKey: `workflow-dispatch:${run.id}`
  });

  logEvent('info', 'workflow_dispatched', {
    workflow_id: workflow.id,
    workflow_run_id: run.id,
    trigger_type: workflow.triggerType,
    action_type: workflow.actionType
  });

  return {
    id: run.id,
    orgId: run.org_id,
    workflowId: run.workflow_id,
    status: run.status,
    triggerData: run.trigger_data,
    linkedRunId: run.linked_run_id,
    error: run.error,
    dedupeKey: run.dedupe_key
  };
}

// ---------------------------------------------------------------------------
// Cron Evaluation
// ---------------------------------------------------------------------------

/**
 * Find all enabled cron-triggered workflows that should run now.
 * Called by the scheduler worker job.
 */
export async function findDueCronWorkflows(
  admin: SupabaseClient,
  now: Date = new Date()
): Promise<WorkflowDefinition[]> {
  const { data, error } = await admin
    .from('workflow_definitions')
    .select('id,org_id,project_id,name,description,enabled,trigger_type,trigger_config,action_type,action_config')
    .eq('trigger_type', 'cron')
    .eq('enabled', true);

  if (error) throw new Error(error.message);

  return (data ?? [])
    .map(rowToDefinition)
    .filter((wf) => isCronDue(wf.triggerConfig, now));
}

/**
 * Simple cron due check — matches hour-level granularity.
 * For production, integrate a proper cron parser.
 */
function isCronDue(config: Record<string, unknown>, now: Date): boolean {
  const cron = typeof config.cron === 'string' ? config.cron.trim() : '';
  if (cron.length === 0) {
    const intervalMinutes = Number(config.interval_minutes ?? 60);
    const safeInterval =
      Number.isFinite(intervalMinutes) && intervalMinutes > 0 ? intervalMinutes : 60;
    const minuteOfDay = now.getUTCHours() * 60 + now.getUTCMinutes();
    return minuteOfDay % safeInterval < 1;
  }

  try {
    return cronMatchesUtc(cron, now);
  } catch (error) {
    logEvent('warn', 'workflow_cron_invalid', {
      cron,
      error: error instanceof Error ? error.message : String(error)
    });
    return false;
  }
}

const MONTH_NAMES: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12
};

const DOW_NAMES: Record<string, number> = {
  sun: 0,
  mon: 1,
  tue: 2,
  wed: 3,
  thu: 4,
  fri: 5,
  sat: 6
};

type FieldRange = {
  min: number;
  max: number;
  names?: Record<string, number>;
  map7To0?: boolean;
};

function parseValueToken(token: string, range: FieldRange): number {
  const raw = token.trim().toLowerCase();
  if (range.names && raw in range.names) return range.names[raw]!;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) throw new Error(`Invalid cron value: ${token}`);
  const value = Math.floor(parsed);
  if (range.map7To0 && value === 7) return 0;
  return value;
}

function addRange(
  set: Set<number>,
  start: number,
  end: number,
  step: number,
  range: FieldRange
): void {
  if (!Number.isFinite(start) || !Number.isFinite(end) || !Number.isFinite(step)) return;
  if (step <= 0) throw new Error(`Invalid cron step: ${step}`);
  if (start > end) throw new Error(`Invalid cron range: ${start}-${end}`);
  const s = Math.max(range.min, start);
  const e = Math.min(range.max, end);
  for (let v = s; v <= e; v += step) set.add(v);
}

function parseCronField(text: string, range: FieldRange): { values: Set<number>; wildcard: boolean } {
  const normalized = text.trim();
  if (normalized === '*' || normalized === '?') {
    const all = new Set<number>();
    addRange(all, range.min, range.max, 1, range);
    return { values: all, wildcard: true };
  }

  const values = new Set<number>();
  const parts = normalized
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  for (const part of parts) {
    const split = part.split('/');
    const base = (split[0] ?? '').trim();
    const step = split.length > 1 ? Math.max(1, Math.floor(Number(split[1]))) : 1;

    if (base === '*' || base === '?') {
      addRange(values, range.min, range.max, step, range);
      continue;
    }

    if (base.includes('-')) {
      const [startRaw, endRaw] = base.split('-');
      const start = parseValueToken(startRaw ?? '', range);
      const end = parseValueToken(endRaw ?? '', range);
      addRange(values, start, end, step, range);
      continue;
    }

    const single = parseValueToken(base, range);
    if (split.length > 1) {
      addRange(values, single, range.max, step, range);
      continue;
    }
    addRange(values, single, single, 1, range);
  }

  for (const value of values) {
    if (value < range.min || value > range.max) {
      throw new Error(`Cron field value out of range (${range.min}-${range.max}): ${value}`);
    }
  }

  return { values, wildcard: false };
}

function cronMatchesUtc(expression: string, now: Date): boolean {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) {
    throw new Error(`Invalid cron expression: "${expression}" (expected 5 fields)`);
  }

  const [minField, hourField, domField, monthField, dowField] = fields as [
    string,
    string,
    string,
    string,
    string
  ];

  const minutes = parseCronField(minField, { min: 0, max: 59 });
  const hours = parseCronField(hourField, { min: 0, max: 23 });
  const dom = parseCronField(domField, { min: 1, max: 31 });
  const months = parseCronField(monthField, { min: 1, max: 12, names: MONTH_NAMES });
  const dow = parseCronField(dowField, { min: 0, max: 6, names: DOW_NAMES, map7To0: true });

  const minute = now.getUTCMinutes();
  const hour = now.getUTCHours();
  const day = now.getUTCDate();
  const month = now.getUTCMonth() + 1;
  const weekday = now.getUTCDay();

  if (!minutes.values.has(minute)) return false;
  if (!hours.values.has(hour)) return false;
  if (!months.values.has(month)) return false;

  const domMatches = dom.values.has(day);
  const dowMatches = dow.values.has(weekday);

  // Vixie cron semantics: if both DOM and DOW are restricted, match is OR.
  if (dom.wildcard && dow.wildcard) return true;
  if (dom.wildcard) return dowMatches;
  if (dow.wildcard) return domMatches;
  return domMatches || dowMatches;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function rowToDefinition(row: unknown): WorkflowDefinition {
  const r = row as Record<string, unknown>;
  return {
    id: Number(r.id ?? 0),
    orgId: String(r.org_id ?? ''),
    projectId: r.project_id ? String(r.project_id) : null,
    name: String(r.name ?? ''),
    description: String(r.description ?? ''),
    enabled: Boolean(r.enabled ?? false),
    triggerType: String(r.trigger_type ?? 'manual') as TriggerType,
    triggerConfig: (r.trigger_config ?? {}) as Record<string, unknown>,
    actionType: String(r.action_type ?? 'agent_run') as ActionType,
    actionConfig: (r.action_config ?? {}) as Record<string, unknown>
  };
}
