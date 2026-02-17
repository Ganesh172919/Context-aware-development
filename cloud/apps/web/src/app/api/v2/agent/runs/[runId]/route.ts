export const runtime = 'nodejs';

import { handleApiV2 } from '@/lib/api/v2Handler';

export async function GET(
  request: Request,
  context: { params: Promise<{ runId: string }> }
): Promise<Response> {
  const { runId } = await context.params;
  return await handleApiV2(request, { endpoint: 'v2.agent_runs.get' }, async (ctx) => {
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
      .select('id,task_order,phase,title,details,status,output,created_at,updated_at,started_at,completed_at')
      .eq('run_id', runId)
      .order('task_order', { ascending: true });
    if (taskError) throw new Error(taskError.message);

    return Response.json({
      run,
      tasks: tasks ?? []
    });
  });
}
