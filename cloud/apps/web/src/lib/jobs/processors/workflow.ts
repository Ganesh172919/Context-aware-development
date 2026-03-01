/**
 * Workflow Dispatch Job Processor — Executes workflow actions
 * (agent run, plugin execute, webhook call).
 * Called by the worker job queue with kind 'workflow.dispatch'.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import type { WorkerJob } from '@/lib/jobs/queue';
import { enqueueWorkerJob } from '@/lib/jobs/queue';
import { buildAgentRunPlan } from '@/lib/agent/runPlanner';
import { routeModel } from '@/lib/agent/modelRouter';
import { writeAuditEvent } from '@/lib/api/audit';
import { resolveEntitlements } from '@/lib/api/entitlements';
import { monthBucketUtc } from '@/lib/api/usageCost';
import { meterWorkflowDispatch } from '@/lib/domain/metering/meteringService';
import { logEvent } from '@/lib/obs/logger';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface WorkflowDispatchResult {
  processed: boolean;
  workflowRunId: number;
  actionType: string;
  linkedRunId?: string;
  webhookStatus?: number;
  error?: string;
}

// ---------------------------------------------------------------------------
// Processor
// ---------------------------------------------------------------------------

type WorkflowProjectRow = { id: string; org_id: string };

async function resolveProjectForOrg(
  admin: SupabaseClient,
  options: { orgId: string; projectId: string }
): Promise<WorkflowProjectRow | null> {
  const { data, error } = await admin
    .from('projects')
    .select('id,org_id')
    .eq('id', options.projectId)
    .eq('org_id', options.orgId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  return data as WorkflowProjectRow;
}

type WorkflowPluginRow = {
  id: string;
  org_id: string;
  visibility: 'private' | 'public';
  status: string;
};

async function resolvePluginVisibleToOrg(
  admin: SupabaseClient,
  options: { orgId: string; pluginId: string }
): Promise<WorkflowPluginRow | null> {
  const { data, error } = await admin
    .from('plugins')
    .select('id,org_id,visibility,status')
    .eq('id', options.pluginId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;

  const plugin = data as unknown as WorkflowPluginRow;
  if (plugin.status !== 'active') return null;
  const visibleToOrg = plugin.visibility === 'public' || String(plugin.org_id) === String(options.orgId);
  if (!visibleToOrg) return null;
  return plugin;
}

async function ensurePluginInstalledForProject(
  admin: SupabaseClient,
  options: { orgId: string; projectId: string; pluginId: string }
): Promise<void> {
  const nowIso = new Date().toISOString();
  const { error } = await admin
    .from('plugin_installs')
    .upsert(
      {
        org_id: options.orgId,
        plugin_id: options.pluginId,
        project_id: options.projectId,
        installed_by_api_key_id: null,
        installed_at: nowIso
      },
      { onConflict: 'org_id,plugin_id,project_id' }
    );
  if (error) throw new Error(error.message);
}

function parseModelPreference(value: unknown): 'balanced' | 'quality' | 'cost' | undefined {
  const raw = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (raw === 'balanced' || raw === 'quality' || raw === 'cost') return raw;
  return undefined;
}

async function createAgentRunFromWorkflow(admin: SupabaseClient, options: {
  orgId: string;
  projectId: string;
  requirement: string;
  workflowId: number;
  workflowRunId: number;
  modelPreference?: 'balanced' | 'quality' | 'cost';
  triggerData: Record<string, unknown>;
}): Promise<{ runId: string }> {
  const entitlements = await resolveEntitlements(admin, options.orgId);
  if (!entitlements.features.automations || !entitlements.features.agentRuns) {
    throw new Error('Agent runs require a paid plan with automation features enabled.');
  }

  const monthBucket = monthBucketUtc(new Date());
  const { count, error: countError } = await admin
    .from('agent_runs')
    .select('id', { count: 'exact', head: true })
    .eq('org_id', options.orgId)
    .gte('created_at', `${monthBucket}T00:00:00.000Z`);
  if (countError) throw new Error(countError.message);
  if ((count ?? 0) >= entitlements.limits.agentRunsMonthly) {
    throw new Error(
      `Agent run monthly limit reached for plan=${entitlements.plan} (limit=${entitlements.limits.agentRunsMonthly}).`
    );
  }

  const project = await resolveProjectForOrg(admin, {
    orgId: options.orgId,
    projectId: options.projectId
  });
  if (!project) throw new Error('Project not found for org');

  const routedModel = routeModel({
    plan: entitlements.plan,
    preference: options.modelPreference,
    requiresCodeGeneration: true,
    requiresLongContext: true
  });
  const plan = buildAgentRunPlan({ requirement: options.requirement });

  const nowIso = new Date().toISOString();
  const { data: runRow, error: runError } = await admin
    .from('agent_runs')
    .insert({
      org_id: options.orgId,
      project_id: options.projectId,
      requirement: options.requirement,
      status: 'queued',
      model_provider: routedModel.provider,
      model_name: routedModel.model,
      model_preference: options.modelPreference ?? 'balanced',
      plan: {
        ...plan,
        model_route: routedModel,
        metadata: {
          workflow_id: options.workflowId,
          workflow_run_id: options.workflowRunId,
          trigger_data: options.triggerData
        }
      },
      result: null,
      attempts: 0,
      created_at: nowIso,
      updated_at: nowIso
    })
    .select('id')
    .single();
  if (runError) throw new Error(runError.message);

  const runId = String((runRow as { id?: unknown }).id ?? '').trim();
  if (!runId) throw new Error('agent_runs insert did not return id');

  const taskRows = plan.tasks.map((task) => ({
    run_id: runId,
    task_order: task.order,
    phase: task.phase,
    title: task.title,
    details: task.details,
    status: 'queued'
  }));
  const { error: tasksError } = await admin.from('agent_run_tasks').insert(taskRows);
  if (tasksError) throw new Error(tasksError.message);

  await enqueueWorkerJob(admin, {
    kind: 'agent.run.execute',
    orgId: options.orgId,
    payload: { run_id: runId },
    priority: 220,
    maxAttempts: 3,
    dedupeKey: `agent-run:${runId}:attempt:1`
  });

  return { runId };
}

async function createPluginExecutionRunFromWorkflow(
  admin: SupabaseClient,
  options: {
    orgId: string;
    projectId: string;
    pluginId: string;
    pluginInput: unknown;
    requirement: string;
    workflowId: number;
    workflowRunId: number;
    modelPreference?: 'balanced' | 'quality' | 'cost';
    triggerData: Record<string, unknown>;
    executionPolicy?: {
      allow_write_paths?: string[];
      allow_write_project_root?: boolean;
      allow_child_process?: boolean;
      timeout_ms?: number;
    };
  }
): Promise<{ runId: string }> {
  const entitlements = await resolveEntitlements(admin, options.orgId);
  if (!entitlements.features.automations || !entitlements.features.agentRuns) {
    throw new Error('Automated plugin execution requires a paid plan with automation features enabled.');
  }

  const monthBucket = monthBucketUtc(new Date());
  const { count, error: countError } = await admin
    .from('agent_runs')
    .select('id', { count: 'exact', head: true })
    .eq('org_id', options.orgId)
    .gte('created_at', `${monthBucket}T00:00:00.000Z`);
  if (countError) throw new Error(countError.message);
  if ((count ?? 0) >= entitlements.limits.agentRunsMonthly) {
    throw new Error(
      `Agent run monthly limit reached for plan=${entitlements.plan} (limit=${entitlements.limits.agentRunsMonthly}).`
    );
  }

  const project = await resolveProjectForOrg(admin, {
    orgId: options.orgId,
    projectId: options.projectId
  });
  if (!project) throw new Error('Project not found for org');

  const modelRoute = {
    provider: 'local',
    model: 'plugin-execute',
    reasoningEffort: 'low',
    estimatedInputCostMicros: 0,
    estimatedOutputCostMicros: 0,
    rationale: 'workflow_plugin_execute'
  };

  const plan = buildAgentRunPlan({ requirement: options.requirement });
  const nowIso = new Date().toISOString();
  const { data: runRow, error: runError } = await admin
    .from('agent_runs')
    .insert({
      org_id: options.orgId,
      project_id: options.projectId,
      requirement: options.requirement,
      status: 'queued',
      model_provider: 'local',
      model_name: 'plugin-execute',
      model_preference: options.modelPreference ?? 'cost',
      plan: {
        ...plan,
        model_route: modelRoute,
        metadata: {
          workflow_id: options.workflowId,
          workflow_run_id: options.workflowRunId,
          trigger_data: options.triggerData,
          plugin_execute: {
            plugin_id: options.pluginId,
            input: options.pluginInput,
            ...(options.executionPolicy ?? {})
          }
        }
      },
      result: null,
      attempts: 0,
      created_at: nowIso,
      updated_at: nowIso
    })
    .select('id')
    .single();
  if (runError) throw new Error(runError.message);

  const runId = String((runRow as { id?: unknown }).id ?? '').trim();
  if (!runId) throw new Error('agent_runs insert did not return id');

  const taskRows = plan.tasks.map((task) => ({
    run_id: runId,
    task_order: task.order,
    phase: task.phase,
    title: task.title,
    details: task.details,
    status: 'queued'
  }));
  const { error: tasksError } = await admin.from('agent_run_tasks').insert(taskRows);
  if (tasksError) throw new Error(tasksError.message);

  await enqueueWorkerJob(admin, {
    kind: 'agent.run.execute',
    orgId: options.orgId,
    payload: { run_id: runId },
    priority: 220,
    maxAttempts: 3,
    dedupeKey: `agent-run:${runId}:attempt:1`
  });

  return { runId };
}

export async function processWorkflowDispatchJob(
  admin: SupabaseClient,
  job: WorkerJob
): Promise<WorkflowDispatchResult> {
  const payload = job.payload as Record<string, unknown>;
  const workflowRunId = Number(payload.workflow_run_id ?? 0);
  const workflowId = Number(payload.workflow_id ?? 0);
  const actionType = String(payload.action_type ?? '');
  const actionConfig = (payload.action_config ?? {}) as Record<string, unknown>;
  const triggerData = (payload.trigger_data ?? {}) as Record<string, unknown>;

  const nowIso = new Date().toISOString();

  // Mark workflow run as running
  await admin
    .from('workflow_runs')
    .update({ status: 'running', started_at: nowIso, updated_at: nowIso })
    .eq('id', workflowRunId);

  try {
    let linkedRunId: string | undefined;
    let webhookStatus: number | undefined;

    switch (actionType) {
      case 'agent_run': {
        const orgId = String(payload.org_id ?? job.org_id ?? '').trim();
        const projectId = String(actionConfig.project_id ?? payload.project_id ?? '').trim();
        const requirement = String(actionConfig.requirement ?? 'Workflow-triggered agent run').trim();
        const modelPreference = parseModelPreference(
          actionConfig.model_preference ?? actionConfig.modelPreference
        );

        if (!orgId) throw new Error('Missing org_id for agent_run action');
        if (!projectId) throw new Error('Missing project_id for agent_run action');
        if (!requirement || requirement.length < 8) {
          throw new Error('Workflow agent_run requirement must be at least 8 characters');
        }

        const created = await createAgentRunFromWorkflow(admin, {
          orgId,
          projectId,
          requirement,
          workflowId,
          workflowRunId,
          modelPreference,
          triggerData
        });
        linkedRunId = created.runId;

        break;
      }

      case 'plugin_execute': {
        const orgId = String(payload.org_id ?? job.org_id ?? '').trim();
        const projectId = String(actionConfig.project_id ?? payload.project_id ?? '').trim();
        const pluginId = String(actionConfig.plugin_id ?? actionConfig.pluginId ?? '').trim();
        const pluginInput = (actionConfig.input ?? actionConfig.payload ?? {}) as unknown;
        const modelPreference = parseModelPreference(
          actionConfig.model_preference ?? actionConfig.modelPreference
        );

        if (!orgId) throw new Error('Missing org_id for plugin_execute action');
        if (!projectId) throw new Error('Missing project_id for plugin_execute action');
        if (!pluginId) throw new Error('Missing plugin_id for plugin_execute action');

        const project = await resolveProjectForOrg(admin, { orgId, projectId });
        if (!project) throw new Error('Project not found for org');

        const plugin = await resolvePluginVisibleToOrg(admin, { orgId, pluginId });
        if (!plugin) throw new Error('Plugin not found or not visible to org');

        await ensurePluginInstalledForProject(admin, { orgId, projectId, pluginId });

        const requirement = String(
          actionConfig.requirement ?? `Execute plugin ${pluginId} via workflow`
        ).trim();
        if (requirement.length < 8) {
          throw new Error('plugin_execute requirement must be at least 8 characters');
        }

        const allowWritePathsRaw = actionConfig.allow_write_paths;
        const allowWritePaths = Array.isArray(allowWritePathsRaw)
          ? allowWritePathsRaw.map((v) => String(v)).filter((v) => v.trim().length > 0).slice(0, 32)
          : undefined;

        const timeoutRaw = actionConfig.timeout_ms;
        const timeoutMs =
          typeof timeoutRaw === 'number'
            ? timeoutRaw
            : typeof timeoutRaw === 'string'
              ? Number(timeoutRaw)
              : undefined;

        const created = await createPluginExecutionRunFromWorkflow(admin, {
          orgId,
          projectId,
          pluginId,
          pluginInput,
          requirement,
          workflowId,
          workflowRunId,
          modelPreference,
          triggerData,
          executionPolicy: {
            ...(allowWritePaths ? { allow_write_paths: allowWritePaths } : {}),
            allow_write_project_root: Boolean(actionConfig.allow_write_project_root ?? false),
            allow_child_process: Boolean(actionConfig.allow_child_process ?? false),
            ...(timeoutMs !== undefined && Number.isFinite(timeoutMs)
              ? { timeout_ms: Math.max(1000, Math.min(300_000, Math.floor(timeoutMs))) }
              : {})
          }
        });
        linkedRunId = created.runId;

        // Best-effort telemetry for marketplace analytics.
        void (async () => {
          await admin.from('plugin_usage_events').insert({
            org_id: orgId,
            plugin_id: pluginId,
            event_type: 'execute',
            metadata: {
              workflow_id: workflowId,
              workflow_run_id: workflowRunId,
              project_id: projectId,
              run_id: created.runId
            },
            occurred_at: nowIso
          });
        })().catch(() => undefined);

        break;
      }

      case 'webhook_call': {
        const webhookUrl = String(actionConfig.url ?? '').trim();
        if (!webhookUrl) throw new Error('Missing url for webhook_call action');

        const controller = new AbortController();
        const timeoutRaw = actionConfig.timeout_ms;
        const timeoutValue =
          typeof timeoutRaw === 'number'
            ? timeoutRaw
            : typeof timeoutRaw === 'string'
              ? Number(timeoutRaw)
              : 10_000;
        const timeoutMs = Math.max(
          1000,
          Math.min(30_000, Number.isFinite(timeoutValue) ? Math.floor(timeoutValue) : 10_000)
        );
        const timeout = setTimeout(() => controller.abort(), timeoutMs);

        const body = JSON.stringify({
          workflow_id: workflowId,
          workflow_run_id: workflowRunId,
          trigger_data: triggerData
        });

        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        const secret = typeof actionConfig.secret === 'string' ? actionConfig.secret : '';
        if (secret.trim().length > 0) {
          const { createHmac } = await import('node:crypto');
          const timestamp = String(Math.floor(Date.now() / 1000));
          const signature = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
          headers['x-contextos-timestamp'] = timestamp;
          headers['x-contextos-signature'] = `sha256=${signature}`;
        }

        try {
          const res = await fetch(webhookUrl, {
            method: 'POST',
            headers,
            body,
            signal: controller.signal
          });
          webhookStatus = res.status;
          if (!res.ok) {
            const text = await res.text().catch(() => '');
            throw new Error(
              `Webhook responded with status=${res.status}: ${text.slice(0, 4000)}`
            );
          }
        } finally {
          clearTimeout(timeout);
        }
        break;
      }

      default:
        throw new Error(`Unknown action_type: ${actionType}`);
    }

    // Mark workflow run as completed
    await admin
      .from('workflow_runs')
      .update({
        status: 'completed',
        completed_at: nowIso,
        updated_at: nowIso,
        linked_run_id: linkedRunId ?? null
      })
      .eq('id', workflowRunId);

    // Meter the workflow dispatch
    const orgId = String(payload.org_id ?? job.org_id ?? '');
    if (orgId) {
      await meterWorkflowDispatch(admin, orgId, workflowId, workflowRunId);
    }

    // Audit
    await writeAuditEvent(admin, {
      orgId: String(payload.org_id ?? job.org_id ?? ''),
      actor: { type: 'user', id: 'system.workflow' },
      action: 'workflow.run.completed',
      target: { type: 'workflow_run', id: String(workflowRunId) },
      details: {
        workflow_id: workflowId,
        action_type: actionType,
        linked_run_id: linkedRunId,
        webhook_status: webhookStatus
      }
    });

    return {
      processed: true,
      workflowRunId,
      actionType,
      linkedRunId,
      ...(webhookStatus !== undefined ? { webhookStatus } : {})
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Workflow dispatch failed';

    // Mark workflow run as failed
    await admin
      .from('workflow_runs')
      .update({
        status: 'failed',
        completed_at: nowIso,
        updated_at: nowIso,
        error: reason
      })
      .eq('id', workflowRunId);

    logEvent('error', 'workflow_dispatch_failed', {
      workflow_run_id: workflowRunId,
      error: reason
    });

    return {
      processed: false,
      workflowRunId,
      actionType,
      error: reason
    };
  }
}
