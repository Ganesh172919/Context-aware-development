import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { ensurePersonalOrg } from '@/lib/workspace/ensurePersonalOrg';

export const dynamic = 'force-dynamic';

type RunRow = {
  id: string;
  project_id: string;
  requirement: string;
  status: string;
  model_provider: string;
  model_name: string;
  attempts: number;
  created_at: string;
  updated_at: string;
};

export default async function Page(): Promise<React.ReactNode> {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user }
  } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const org = await ensurePersonalOrg({ supabase, userId: user.id });

  const [{ data: projects, error: projectsError }, { data: runs, error: runsError }] =
    await Promise.all([
      supabase
        .from('projects')
        .select('id,name')
        .eq('org_id', org.id)
        .order('created_at', { ascending: false }),
      supabase
        .from('agent_runs')
        .select(
          'id,project_id,requirement,status,model_provider,model_name,attempts,created_at,updated_at'
        )
        .eq('org_id', org.id)
        .order('created_at', { ascending: false })
        .limit(50)
    ]);

  if (projectsError) throw new Error(projectsError.message);
  if (runsError) throw new Error(runsError.message);

  const projectNameById = new Map<string, string>();
  for (const p of projects ?? []) {
    projectNameById.set(p.id, p.name);
  }

  const rows = (runs ?? []) as unknown as RunRow[];

  return (
    <main>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div>
          <h1 style={{ margin: 0 }}>Runs</h1>
          <div className="muted" style={{ fontSize: 12 }}>
            Org: <code>{org.id}</code>
          </div>
        </div>
        <div className="row">
          <Link className="btn" href="/dashboard">
            Back
          </Link>
          <Link className="btn" href="/dashboard/runs/new">
            New run
          </Link>
        </div>
      </div>

      <div style={{ height: 16 }} />

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Recent runs</h2>
        {rows.length === 0 ? (
          <p className="muted">No runs yet.</p>
        ) : (
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {rows.map((run) => {
              const projectName = projectNameById.get(run.project_id) ?? run.project_id;
              const excerpt =
                run.requirement.length > 120 ? `${run.requirement.slice(0, 117)}...` : run.requirement;
              return (
                <li key={run.id} style={{ marginBottom: 10 }}>
                  <div className="row" style={{ gap: 10, alignItems: 'baseline' }}>
                    <Link href={`/dashboard/runs/${run.id}`}>
                      <code>{run.id}</code>
                    </Link>
                    <span className="muted">{run.status}</span>
                    <span className="muted" style={{ fontSize: 12 }}>
                      {projectName} · attempt {run.attempts}
                    </span>
                  </div>
                  <div className="muted" style={{ fontSize: 12 }}>
                    {excerpt}
                  </div>
                  <div className="muted" style={{ fontSize: 12 }}>
                    {run.model_provider}:{run.model_name} · {new Date(run.created_at).toLocaleString()}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </main>
  );
}
