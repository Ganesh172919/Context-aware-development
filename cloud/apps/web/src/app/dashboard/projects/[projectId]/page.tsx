import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { ensurePersonalOrg } from '@/lib/workspace/ensurePersonalOrg';

export default async function Page(props: {
  params: Promise<{ projectId: string }>;
}): Promise<React.ReactNode> {
  const { projectId } = await props.params;
  const supabase = await createSupabaseServerClient();
  const {
    data: { user }
  } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const org = await ensurePersonalOrg({ supabase, userId: user.id });
  const { data: project, error: projectError } = await supabase
    .from('projects')
    .select('id,name,created_at')
    .eq('id', projectId)
    .eq('org_id', org.id)
    .maybeSingle();
  if (projectError) throw new Error(projectError.message);
  if (!project) redirect('/dashboard');

  const { data: latestBundle } = await supabase
    .from('bundle_versions')
    .select('hash,created_at,size_bytes')
    .eq('project_id', projectId)
    .order('created_at', { ascending: false })
    .limit(1);

  const { data: latestMetrics } = await supabase
    .from('product_metrics_snapshots')
    .select('captured_at,created_at,snapshot')
    .eq('project_id', projectId)
    .order('captured_at', { ascending: false })
    .limit(1);

  const latestMetricsRow = latestMetrics?.[0] as
    | { captured_at: string; created_at: string; snapshot?: unknown }
    | undefined;
  const snapshot = (latestMetricsRow?.snapshot ?? null) as any;
  const activation = snapshot?.activation as any;
  const retention = snapshot?.retention as any;
  const retrieval = snapshot?.retrieval as any;
  const quality = snapshot?.quality as any;

  return (
    <main>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div>
          <h1 style={{ margin: 0 }}>{project.name}</h1>
          <div className="muted" style={{ fontSize: 12 }}>
            Project ID: <code>{project.id}</code>
          </div>
        </div>
        <div className="row">
          <Link className="btn" href="/dashboard">
            Back
          </Link>
        </div>
      </div>

      <div style={{ height: 16 }} />

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Latest bundle</h2>
        {latestBundle && latestBundle.length > 0 ? (
          <div>
            <div>
              hash: <code>{latestBundle[0].hash}</code>
            </div>
            <div className="muted" style={{ fontSize: 12 }}>
              {new Date(latestBundle[0].created_at).toLocaleString()} · {latestBundle[0].size_bytes}{' '}
              bytes
            </div>
          </div>
        ) : (
          <p className="muted">No bundles uploaded yet.</p>
        )}
      </div>

      <div style={{ height: 16 }} />

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Latest metrics</h2>
        {latestMetricsRow ? (
          <div className="muted">
            <div>captured: {new Date(latestMetricsRow.captured_at).toLocaleString()}</div>
            {snapshot ? (
              <>
                <div style={{ height: 8 }} />
                <div>
                  activation: activated=<code>{String(activation?.activated ?? false)}</code>,
                  cad_commands_7d=
                  <code>{activation?.cad_commands_7d ?? 0}</code>, task_sessions_7d=
                  <code>{activation?.task_sessions_7d ?? 0}</code>
                </div>
                <div>
                  retention: weekly_active=
                  <code>{String(retention?.weekly_active_repository ?? false)}</code>
                </div>
                <div>
                  retrieval: feedback_events=<code>{retrieval?.feedback_events ?? 0}</code>,
                  acceptance_rate=
                  <code>{retrieval?.acceptance_rate ?? 0}</code>
                </div>
                <div>
                  quality: overdue_rate=<code>{quality?.overdue_review_rate ?? 0}</code>,
                  duplicate_clusters=
                  <code>{quality?.duplicate_cluster_count ?? 0}</code>
                </div>
              </>
            ) : null}
          </div>
        ) : (
          <p className="muted">No metrics uploaded yet.</p>
        )}
      </div>
    </main>
  );
}
