import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { ensurePersonalOrg } from '@/lib/workspace/ensurePersonalOrg';
import RunProgressClient from './runProgressClient';
import RunActionsClient from './runActionsClient';

export const dynamic = 'force-dynamic';

type AgentRunRow = {
  id: string;
  org_id: string;
  project_id: string;
  requirement: string;
  status: string;
  model_provider: string;
  model_name: string;
  model_preference: string;
  plan: unknown;
  result: unknown;
  error: string | null;
  attempts: number;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  completed_at: string | null;
};

type TaskRow = {
  id: string;
  task_order: number;
  phase: string;
  title: string;
  status: string;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  completed_at: string | null;
};

type ProgressRow = {
  phase: string;
  pct: number;
  message: string;
  updated_at: string;
  attempt: number;
};

function clampAttempt(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 1;
  return Math.max(1, Math.min(20, Math.floor(n)));
}

export default async function Page(props: {
  params: Promise<{ runId: string }>;
}): Promise<React.ReactNode> {
  const { runId } = await props.params;
  const supabase = await createSupabaseServerClient();
  const {
    data: { user }
  } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const org = await ensurePersonalOrg({ supabase, userId: user.id });

  const { data: runRow, error: runError } = await supabase
    .from('agent_runs')
    .select(
      'id,org_id,project_id,requirement,status,model_provider,model_name,model_preference,plan,result,error,attempts,created_at,updated_at,started_at,completed_at'
    )
    .eq('id', runId)
    .eq('org_id', org.id)
    .maybeSingle();
  if (runError) throw new Error(runError.message);
  if (!runRow) redirect('/dashboard/runs');

  const run = runRow as unknown as AgentRunRow;
  const result = (run.result ?? null) as any;
  const lastAttempt = clampAttempt(result?.attempt ?? run.attempts ?? 1);
  const progressAttempt = ['queued', 'awaiting_runner'].includes(run.status)
    ? clampAttempt(Number(run.attempts ?? 0) + 1)
    : lastAttempt;
  const artifactAttempt = lastAttempt;
  const attempt = artifactAttempt;

  const [
    { data: project, error: projectError },
    { data: tasks, error: tasksError },
    { data: progress, error: progressError },
    { data: artifacts, error: artifactsError }
  ] = await Promise.all([
    supabase
      .from('projects')
      .select('id,name')
      .eq('id', run.project_id)
      .eq('org_id', org.id)
      .maybeSingle(),
    supabase
      .from('agent_run_tasks')
      .select('id,task_order,phase,title,status,created_at,updated_at,started_at,completed_at')
      .eq('run_id', run.id)
      .order('task_order', { ascending: true }),
    supabase
      .from('agent_run_progress')
      .select('phase,pct,message,updated_at,attempt')
      .eq('org_id', org.id)
      .eq('run_id', run.id)
      .eq('attempt', progressAttempt)
      .order('updated_at', { ascending: true })
      .limit(200),
    supabase
      .from('run_artifacts')
      .select('kind,attempt,sha256,size_bytes,created_at')
      .eq('org_id', org.id)
      .eq('run_id', run.id)
      .eq('attempt', artifactAttempt)
      .order('created_at', { ascending: false })
  ]);

  if (projectError) throw new Error(projectError.message);
  if (tasksError) throw new Error(tasksError.message);
  if (progressError) throw new Error(progressError.message);
  if (artifactsError) throw new Error(artifactsError.message);

  const tasksRows = (tasks ?? []) as unknown as TaskRow[];
  const progressRows = (progress ?? []) as unknown as ProgressRow[];

  const patchArtifact = (artifacts ?? []).find((a: any) => a.kind === 'patch.diff');
  const evidenceArtifact = (artifacts ?? []).find((a: any) => a.kind === 'evidence.json');

  const showPolling = ['queued', 'running', 'awaiting_runner'].includes(run.status);

  return (
    <main>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div>
          <h1 style={{ margin: 0 }}>Run</h1>
          <div className="muted" style={{ fontSize: 12 }}>
            <code>{run.id}</code> · <span>{run.status}</span> · attempt {attempt}
          </div>
          <div className="muted" style={{ fontSize: 12 }}>
            project:{' '}
            <code>
              {project?.name ? `${project.name} (${run.project_id})` : run.project_id}
            </code>
          </div>
        </div>
        <div className="row" style={{ flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end' }}>
          <Link className="btn" href="/dashboard/runs">
            Back
          </Link>
          <RunActionsClient runId={run.id} status={run.status} />
          {patchArtifact ? (
            <a
              className="btn"
              href={`/api/v3/agent/runs/${encodeURIComponent(run.id)}/artifacts/patch.diff?attempt=${attempt}`}
            >
              Download patch
            </a>
          ) : null}
          {evidenceArtifact ? (
            <a
              className="btn"
              href={`/api/v3/agent/runs/${encodeURIComponent(run.id)}/artifacts/evidence.json?attempt=${attempt}`}
            >
              Download evidence
            </a>
          ) : null}
        </div>
      </div>

      <div style={{ height: 16 }} />

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Requirement</h2>
        <div className="muted" style={{ whiteSpace: 'pre-wrap' }}>
          {run.requirement}
        </div>
        {run.error ? (
          <>
            <div style={{ height: 12 }} />
            <div className="muted">
              error: <code>{run.error}</code>
            </div>
          </>
        ) : null}
        <div style={{ height: 12 }} />
        <div className="muted" style={{ fontSize: 12 }}>
          model: <code>{run.model_provider}:{run.model_name}</code> · preference:{' '}
          <code>{run.model_preference}</code>
        </div>
        <div className="muted" style={{ fontSize: 12 }}>
          created: {new Date(run.created_at).toLocaleString()}
          {run.started_at ? ` · started: ${new Date(run.started_at).toLocaleString()}` : ''}
          {run.completed_at ? ` · completed: ${new Date(run.completed_at).toLocaleString()}` : ''}
        </div>
      </div>

      <div style={{ height: 16 }} />

      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ marginTop: 0 }}>Progress</h2>
          <div className="row">
            <Link className="btn" href={`/dashboard/runs/${encodeURIComponent(run.id)}/patch?attempt=${attempt}`}>
              Patch view
            </Link>
            <Link className="btn" href={`/dashboard/runs/${encodeURIComponent(run.id)}/evidence?attempt=${attempt}`}>
              Evidence view
            </Link>
          </div>
        </div>
        <RunProgressClient
          runId={run.id}
          attempt={progressAttempt}
          initial={progressRows}
          polling={showPolling}
        />
        {progressRows.length === 0 ? <p className="muted">No progress reported yet.</p> : null}
      </div>

      <div style={{ height: 16 }} />

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Tasks</h2>
        {tasksRows.length === 0 ? (
          <p className="muted">No tasks found.</p>
        ) : (
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {tasksRows.map((t) => (
              <li key={t.id} style={{ marginBottom: 6 }}>
                <span className="muted" style={{ fontSize: 12 }}>
                  [{String(t.task_order).padStart(2, '0')}] {t.phase} · {t.status}
                </span>{' '}
                {t.title}
              </li>
            ))}
          </ul>
        )}
      </div>
    </main>
  );
}
