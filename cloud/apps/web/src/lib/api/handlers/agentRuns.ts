import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { buildAgentRunPlan } from '@/lib/agent/runPlanner';
import { routeModel } from '@/lib/agent/modelRouter';
import { writeAuditEvent } from '@/lib/api/audit';
import { monthBucketUtc } from '@/lib/api/usageCost';
import { handleApiV2, type ApiV2AuthedContext } from '@/lib/api/v2Handler';
import { handleApiV3 } from '@/lib/api/v3Handler';
import { enqueueWorkerJob } from '@/lib/jobs/queue';

export type AgentRunsApiVersion = 'v2' | 'v3';

const CreateAgentRunBody = z
  .object({
    project_id: z.string().uuid(),
    requirement: z.string().min(8).max(4000),
    model_preference: z.enum(['balanced', 'quality', 'cost']).optional(),
    metadata: z.record(z.string(), z.unknown()).optional()
  })
  .strict();

const ListAgentRunsQuery = z
  .object({
    project_id: z.string().uuid().optional(),
    status: z.enum(['queued', 'running', 'completed', 'failed', 'canceled']).optional(),
    limit: z.number().int().min(1).max(100).default(25)
  })
  .strict();

async function resolveProjectForOrg(options: {
  admin: SupabaseClient;
  projectId: string;
  orgId: string;
}): Promise<{ id: string; org_id: string } | null> {
  const { data, error } = await options.admin
    .from('projects')
    .select('id,org_id')
    .eq('id', options.projectId)
    .eq('org_id', options.orgId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

async function handleVersionedAuthedRequest(
  request: Request,
  options: {
    apiVersion: AgentRunsApiVersion;
    endpoint: string;
  },
  handler: (ctx: ApiV2AuthedContext) => Promise<Response>
): Promise<Response> {
  if (options.apiVersion === 'v3') {
    return await handleApiV3(request, { endpoint: options.endpoint }, handler);
  }
  return await handleApiV2(request, { endpoint: options.endpoint }, handler);
}

export async function listAgentRuns(
  request: Request,
  options: { apiVersion: AgentRunsApiVersion }
): Promise<Response> {
  return await handleVersionedAuthedRequest(
    request,
    { apiVersion: options.apiVersion, endpoint: `${options.apiVersion}.agent_runs.list` },
    async (ctx) => {
      const url = new URL(request.url);
      const parsed = ListAgentRunsQuery.safeParse({
        project_id: url.searchParams.get('project_id') ?? undefined,
        status: url.searchParams.get('status') ?? undefined,
        limit: url.searchParams.get('limit') ? Number(url.searchParams.get('limit')) : undefined
      });
      if (!parsed.success) return Response.json({ error: 'Invalid query' }, { status: 400 });

      let query = ctx.admin
        .from('agent_runs')
        .select(
          'id,project_id,requirement,status,model_provider,model_name,model_preference,created_at,updated_at,started_at,completed_at,error'
        )
        .eq('org_id', ctx.auth.orgId)
        .order('created_at', { ascending: false })
        .limit(parsed.data.limit);

      if (parsed.data.project_id) query = query.eq('project_id', parsed.data.project_id);
      if (parsed.data.status) query = query.eq('status', parsed.data.status);

      const { data, error } = await query;
      if (error) throw new Error(error.message);

      return Response.json({ runs: data ?? [] });
    }
  );
}

export async function createAgentRun(
  request: Request,
  options: { apiVersion: AgentRunsApiVersion }
): Promise<Response> {
  return await handleVersionedAuthedRequest(
    request,
    { apiVersion: options.apiVersion, endpoint: `${options.apiVersion}.agent_runs.create` },
    async (ctx) => {
      if (!ctx.entitlements.features.agentRuns || !ctx.entitlements.features.automations) {
        return Response.json(
          { error: 'Agent runs require a paid plan with automation features enabled.' },
          { status: 402 }
        );
      }

      const body = await request.json().catch(() => null);
      const parsed = CreateAgentRunBody.safeParse(body);
      if (!parsed.success) {
        return Response.json({ error: 'Invalid request' }, { status: 400 });
      }

      const project = await resolveProjectForOrg({
        admin: ctx.admin,
        projectId: parsed.data.project_id,
        orgId: ctx.auth.orgId
      });
      if (!project) return Response.json({ error: 'Project not found' }, { status: 404 });

      const monthBucket = monthBucketUtc(ctx.now);
      const { count, error: countError } = await ctx.admin
        .from('agent_runs')
        .select('id', { count: 'exact', head: true })
        .eq('org_id', ctx.auth.orgId)
        .gte('created_at', `${monthBucket}T00:00:00.000Z`);
      if (countError) throw new Error(countError.message);

      if ((count ?? 0) >= ctx.entitlements.limits.agentRunsMonthly) {
        return Response.json(
          {
            error:
              `Agent run monthly limit reached for plan=${ctx.entitlements.plan} ` +
              `(limit=${ctx.entitlements.limits.agentRunsMonthly}).`
          },
          { status: 402 }
        );
      }

      const routedModel = routeModel({
        plan: ctx.entitlements.plan,
        preference: parsed.data.model_preference,
        requiresCodeGeneration: true,
        requiresLongContext: true
      });
      const plan = buildAgentRunPlan({ requirement: parsed.data.requirement });

      const { data: runRow, error: runError } = await ctx.admin
        .from('agent_runs')
        .insert({
          org_id: ctx.auth.orgId,
          project_id: parsed.data.project_id,
          requirement: parsed.data.requirement,
          status: 'queued',
          model_provider: routedModel.provider,
          model_name: routedModel.model,
          model_preference: parsed.data.model_preference ?? 'balanced',
          plan: {
            ...plan,
            model_route: routedModel,
            metadata: parsed.data.metadata ?? {}
          },
          result: null,
          attempts: 0
        })
        .select(
          'id,project_id,requirement,status,model_provider,model_name,model_preference,created_at,updated_at'
        )
        .single();
      if (runError) throw new Error(runError.message);

      const taskRows = plan.tasks.map((task) => ({
        run_id: runRow.id,
        task_order: task.order,
        phase: task.phase,
        title: task.title,
        details: task.details,
        status: 'queued'
      }));

      const { error: tasksError } = await ctx.admin.from('agent_run_tasks').insert(taskRows);
      if (tasksError) throw new Error(tasksError.message);

      await enqueueWorkerJob(ctx.admin, {
        kind: 'agent.run.execute',
        orgId: ctx.auth.orgId,
        payload: { run_id: runRow.id },
        priority: 220,
        maxAttempts: 3,
        dedupeKey: `agent-run:${runRow.id}:attempt:1`
      });

      await writeAuditEvent(ctx.admin, {
        orgId: ctx.auth.orgId,
        actor: { type: 'api_key', id: ctx.auth.apiKeyId },
        action: 'agent_run.create',
        target: { type: 'agent_run', id: runRow.id },
        ip: ctx.ip,
        userAgent: ctx.userAgent,
        requestId: ctx.requestId,
        details: {
          project_id: parsed.data.project_id,
          model_provider: routedModel.provider,
          model_name: routedModel.model,
          task_count: plan.tasks.length
        }
      });

      return Response.json(
        {
          run: {
            ...runRow,
            plan_summary: {
              family: plan.family,
              risk_profile: plan.riskProfile,
              task_count: plan.tasks.length
            }
          },
          tasks: plan.tasks
        },
        { status: 201 }
      );
    }
  );
}

export async function getAgentRun(
  request: Request,
  context: { params: Promise<{ runId: string }> },
  options: { apiVersion: AgentRunsApiVersion }
): Promise<Response> {
  const { runId } = await context.params;
  return await handleVersionedAuthedRequest(
    request,
    { apiVersion: options.apiVersion, endpoint: `${options.apiVersion}.agent_runs.get` },
    async (ctx) => {
      const { data: run, error: runError } = await ctx.admin
        .from('agent_runs')
        .select(
          'id,org_id,project_id,requirement,status,model_provider,model_name,model_preference,plan,result,error,attempts,created_at,updated_at,started_at,completed_at'
        )
        .eq('id', runId)
        .eq('org_id', ctx.auth.orgId)
        .maybeSingle();
      if (runError) throw new Error(runError.message);
      if (!run) return Response.json({ error: 'Run not found' }, { status: 404 });

      const { data: tasks, error: taskError } = await ctx.admin
        .from('agent_run_tasks')
        .select(
          'id,task_order,phase,title,details,status,output,created_at,updated_at,started_at,completed_at'
        )
        .eq('run_id', runId)
        .order('task_order', { ascending: true });
      if (taskError) throw new Error(taskError.message);

      return Response.json({
        run,
        tasks: tasks ?? []
      });
    }
  );
}
