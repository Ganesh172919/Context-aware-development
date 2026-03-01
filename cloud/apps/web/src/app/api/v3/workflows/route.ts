export const runtime = 'nodejs';

import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { resolveRequestContext } from '@/lib/api/requestContext';
import { requireRunnerAuth } from '@/lib/api/runnerAuth';
import { handleApiV1 } from '@/lib/api/v1Handler';
import {
  listWorkflows,
  createWorkflow,
  type TriggerType,
  type ActionType
} from '@/lib/domain/workflows/workflowService';

// ---------------------------------------------------------------------------
// GET /api/v3/workflows — List workflow definitions for org
// ---------------------------------------------------------------------------

export async function GET(request: Request): Promise<Response> {
  return handleApiV1(request, { endpoint: 'v3.workflows.list' }, async (ctx) => {
    const url = new URL(request.url);
    const projectId = url.searchParams.get('project_id') ?? undefined;

    const workflows = await listWorkflows(ctx.admin, ctx.auth.orgId, projectId);

    return Response.json({ workflows }, { status: 200 });
  });
}

// ---------------------------------------------------------------------------
// POST /api/v3/workflows — Create a new workflow definition
// ---------------------------------------------------------------------------

const CreateWorkflowSchema = z
  .object({
    name: z.string().min(1).max(200),
    description: z.string().max(2000).default(''),
    project_id: z.string().uuid().optional(),
    trigger_type: z.enum(['cron', 'webhook', 'bundle_push', 'metric_upload', 'manual']),
    trigger_config: z.record(z.string(), z.unknown()).default({}),
    action_type: z.enum(['agent_run', 'plugin_execute', 'webhook_call']),
    action_config: z.record(z.string(), z.unknown()).default({})
  })
  .strict();

export async function POST(request: Request): Promise<Response> {
  return handleApiV1(request, { endpoint: 'v3.workflows.create' }, async (ctx) => {
    // Check automations feature gate
    if (!ctx.entitlements.features.automations) {
      return Response.json(
        { error: 'Workflow automations require a Pro or higher plan.' },
        { status: 402 }
      );
    }

    const body = await request.json().catch(() => null);
    const parsed = CreateWorkflowSchema.safeParse(body);

    if (!parsed.success) {
      return Response.json(
        { error: 'Invalid request', details: parsed.error.issues },
        { status: 400 }
      );
    }

    const workflow = await createWorkflow(ctx.admin, {
      orgId: ctx.auth.orgId,
      projectId: parsed.data.project_id,
      name: parsed.data.name,
      description: parsed.data.description,
      triggerType: parsed.data.trigger_type as TriggerType,
      triggerConfig: parsed.data.trigger_config,
      actionType: parsed.data.action_type as ActionType,
      actionConfig: parsed.data.action_config
    });

    return Response.json({ workflow }, { status: 201 });
  });
}
