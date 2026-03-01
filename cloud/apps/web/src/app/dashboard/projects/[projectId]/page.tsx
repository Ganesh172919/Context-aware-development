import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { ensurePersonalOrg } from '@/lib/workspace/ensurePersonalOrg';

export const dynamic = 'force-dynamic';

type BundleRow = { hash: string; created_at: string; size_bytes: number };
type RunnerRow = {
  id: string;
  project_id: string | null;
  name: string;
  status: string;
  capabilities: Record<string, unknown>;
  last_heartbeat_at: string | null;
  created_at: string;
};
type ApiKeyRow = {
  id: string;
  name: string;
  key_prefix: string;
  status: string;
  scopes: string[] | null;
  created_at: string;
  last_used_at: string | null;
};
type WorkflowRow = {
  id: number;
  name: string;
  enabled: boolean;
  trigger_type: string;
  action_type: string;
  created_at: string;
  updated_at: string;
};
type RunRow = {
  id: string;
  requirement: string;
  status: string;
  attempts: number;
  created_at: string;
};
type UsageAggRow = {
  request_count: number | null;
  input_tokens: number | null;
  output_tokens: number | null;
  compute_millis: number | null;
  storage_bytes: number | null;
  plugin_executions: number | null;
};

function monthBucketUtc(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}-01`;
}

function safeNumber(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.floor(n));
}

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

  const month = monthBucketUtc(new Date());
  const monthStartIso = `${month}T00:00:00.000Z`;

  const [
    { data: bundles, error: bundlesError },
    { data: latestMetrics, error: metricsError },
    { data: projectRunners, error: projectRunnersError },
    { data: globalRunners, error: globalRunnersError },
    { data: workflows, error: workflowsError },
    { data: apiKeys, error: apiKeysError },
    { data: runs, error: runsError },
    { data: usageAgg, error: usageAggError }
  ] = await Promise.all([
    supabase
      .from('bundle_versions')
      .select('hash,created_at,size_bytes')
      .eq('project_id', projectId)
      .order('created_at', { ascending: false })
      .limit(10),
    supabase
      .from('product_metrics_snapshots')
      .select('captured_at,created_at,snapshot')
      .eq('project_id', projectId)
      .order('captured_at', { ascending: false })
      .limit(1),
    supabase
      .from('runners')
      .select('id,project_id,name,status,capabilities,last_heartbeat_at,created_at')
      .eq('org_id', org.id)
      .eq('project_id', projectId)
      .order('last_heartbeat_at', { ascending: false })
      .limit(25),
    supabase
      .from('runners')
      .select('id,project_id,name,status,capabilities,last_heartbeat_at,created_at')
      .eq('org_id', org.id)
      .is('project_id', null)
      .order('last_heartbeat_at', { ascending: false })
      .limit(25),
    supabase
      .from('workflow_definitions')
      .select('id,name,enabled,trigger_type,action_type,created_at,updated_at')
      .eq('org_id', org.id)
      .eq('project_id', projectId)
      .order('created_at', { ascending: false })
      .limit(25),
    supabase
      .from('api_keys')
      .select('id,name,key_prefix,status,scopes,created_at,last_used_at')
      .eq('org_id', org.id)
      .order('created_at', { ascending: false })
      .limit(20),
    supabase
      .from('agent_runs')
      .select('id,requirement,status,attempts,created_at')
      .eq('org_id', org.id)
      .eq('project_id', projectId)
      .order('created_at', { ascending: false })
      .limit(10),
    supabase
      .from('usage_events_v2')
      .select(
        'request_count:request_count.sum(),input_tokens:input_tokens.sum(),output_tokens:output_tokens.sum(),compute_millis:compute_millis.sum(),storage_bytes:storage_bytes.sum(),plugin_executions:plugin_executions.sum()'
      )
      .eq('org_id', org.id)
      .eq('project_id', projectId)
      .gte('occurred_at', monthStartIso)
      .maybeSingle()
  ]);

  if (bundlesError) throw new Error(bundlesError.message);
  if (metricsError) throw new Error(metricsError.message);
  if (projectRunnersError) throw new Error(projectRunnersError.message);
  if (globalRunnersError) throw new Error(globalRunnersError.message);
  if (workflowsError) throw new Error(workflowsError.message);
  if (apiKeysError) throw new Error(apiKeysError.message);
  if (runsError) throw new Error(runsError.message);
  if (usageAggError) throw new Error(usageAggError.message);

  const bundleRows = (bundles ?? []) as unknown as BundleRow[];
  const latestBundle = bundleRows[0] ?? null;
  const runnerRows = (projectRunners ?? []) as unknown as RunnerRow[];
  const globalRunnerRows = (globalRunners ?? []) as unknown as RunnerRow[];
  const workflowRows = (workflows ?? []) as unknown as WorkflowRow[];
  const keyRows = (apiKeys ?? []) as unknown as ApiKeyRow[];
  const runRows = (runs ?? []) as unknown as RunRow[];

  const latestMetricsRow = latestMetrics?.[0] as
    | { captured_at: string; created_at: string; snapshot?: unknown }
    | undefined;
  const snapshot = (latestMetricsRow?.snapshot ?? null) as any;
  const activation = snapshot?.activation as any;
  const retention = snapshot?.retention as any;
  const retrieval = snapshot?.retrieval as any;
  const quality = snapshot?.quality as any;

  const usage = (usageAgg ?? null) as unknown as UsageAggRow | null;
  const usageRequestCount = safeNumber(usage?.request_count);
  const usageInputTokens = safeNumber(usage?.input_tokens);
  const usageOutputTokens = safeNumber(usage?.output_tokens);
  const usageComputeMillis = safeNumber(usage?.compute_millis);
  const usageStorageBytes = safeNumber(usage?.storage_bytes);
  const usagePluginExecutions = safeNumber(usage?.plugin_executions);

  return (
    <main>
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h1 style={{ margin: 0 }}>{project.name}</h1>
          <div className="muted" style={{ fontSize: 12 }}>
            Project ID: <code>{project.id}</code>
          </div>
        </div>
        <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
          <Link className="btn" href="/dashboard">
            Back
          </Link>
          <Link className="btn" href="/dashboard/runs/new">
            New run
          </Link>
          <Link className="btn" href="/dashboard/usage">
            Usage
          </Link>
        </div>
      </div>

      <div style={{ height: 16 }} />

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Bundles</h2>
        {latestBundle ? (
          <div>
            <div>
              latest hash: <code>{latestBundle.hash}</code>
            </div>
            <div className="muted" style={{ fontSize: 12 }}>
              {new Date(latestBundle.created_at).toLocaleString()} - {latestBundle.size_bytes} bytes
            </div>
            <div style={{ height: 10 }} />
            <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>
              recent
            </div>
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {bundleRows.map((b) => (
                <li key={b.hash}>
                  <code>{b.hash}</code>{' '}
                  <span className="muted" style={{ fontSize: 12 }}>
                    ({new Date(b.created_at).toLocaleString()}, {b.size_bytes} bytes)
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="muted">No bundles uploaded yet.</p>
        )}
      </div>

      <div style={{ height: 16 }} />

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Usage (project) - this month</h2>
        <div className="muted" style={{ fontSize: 12 }}>
          month bucket: <code>{month}</code>
        </div>
        <div style={{ height: 8 }} />
        <div className="muted">
          <div>
            requests: <code>{usageRequestCount}</code>
          </div>
          <div>
            tokens: in=<code>{usageInputTokens}</code>, out=<code>{usageOutputTokens}</code>
          </div>
          <div>
            compute: <code>{usageComputeMillis}</code> ms
          </div>
          <div>
            storage: <code>{usageStorageBytes}</code> bytes
          </div>
          <div>
            plugin executions: <code>{usagePluginExecutions}</code>
          </div>
        </div>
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
                  cad_commands_7d=<code>{activation?.cad_commands_7d ?? 0}</code>,
                  task_sessions_7d=<code>{activation?.task_sessions_7d ?? 0}</code>
                </div>
                <div>
                  retention: weekly_active=<code>{String(retention?.weekly_active_repository ?? false)}</code>
                </div>
                <div>
                  retrieval: feedback_events=<code>{retrieval?.feedback_events ?? 0}</code>, acceptance_rate=
                  <code>{retrieval?.acceptance_rate ?? 0}</code>
                </div>
                <div>
                  quality: overdue_rate=<code>{quality?.overdue_review_rate ?? 0}</code>, duplicate_clusters=
                  <code>{quality?.duplicate_cluster_count ?? 0}</code>
                </div>
              </>
            ) : null}
          </div>
        ) : (
          <p className="muted">No metrics uploaded yet.</p>
        )}
      </div>

      <div style={{ height: 16 }} />

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Recent runs</h2>
        {runRows.length === 0 ? (
          <p className="muted">No runs yet.</p>
        ) : (
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {runRows.map((run) => {
              const excerpt =
                run.requirement.length > 120 ? `${run.requirement.slice(0, 117)}...` : run.requirement;
              return (
                <li key={run.id} style={{ marginBottom: 10 }}>
                  <div className="row" style={{ gap: 10, alignItems: 'baseline' }}>
                    <Link href={`/dashboard/runs/${encodeURIComponent(run.id)}`}>
                      <code>{run.id}</code>
                    </Link>
                    <span className="muted">{run.status}</span>
                    <span className="muted" style={{ fontSize: 12 }}>
                      attempt {run.attempts}
                    </span>
                  </div>
                  <div className="muted" style={{ fontSize: 12 }}>
                    {excerpt}
                  </div>
                  <div className="muted" style={{ fontSize: 12 }}>
                    {new Date(run.created_at).toLocaleString()}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div style={{ height: 16 }} />

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Runners</h2>
        {runnerRows.length === 0 && globalRunnerRows.length === 0 ? (
          <p className="muted">No runners registered yet.</p>
        ) : (
          <div>
            {runnerRows.length > 0 ? (
              <>
                <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>
                  Project-scoped
                </div>
                <ul style={{ margin: 0, paddingLeft: 18 }}>
                  {runnerRows.map((r) => (
                    <li key={r.id}>
                      <code>{r.id}</code>{' '}
                      <span className="muted" style={{ fontSize: 12 }}>
                        ({r.name}, {r.status}, heartbeat{' '}
                        {r.last_heartbeat_at ? new Date(r.last_heartbeat_at).toLocaleString() : 'never'})
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            ) : null}

            {globalRunnerRows.length > 0 ? (
              <>
                <div style={{ height: 10 }} />
                <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>
                  Org-global
                </div>
                <ul style={{ margin: 0, paddingLeft: 18 }}>
                  {globalRunnerRows.map((r) => (
                    <li key={r.id}>
                      <code>{r.id}</code>{' '}
                      <span className="muted" style={{ fontSize: 12 }}>
                        ({r.name}, {r.status}, heartbeat{' '}
                        {r.last_heartbeat_at ? new Date(r.last_heartbeat_at).toLocaleString() : 'never'})
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
          </div>
        )}
      </div>

      <div style={{ height: 16 }} />

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Workflows</h2>
        {workflowRows.length === 0 ? (
          <p className="muted">No workflows configured yet.</p>
        ) : (
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {workflowRows.map((wf) => (
              <li key={String(wf.id)}>
                <code>{wf.id}</code>{' '}
                <span className="muted" style={{ fontSize: 12 }}>
                  ({wf.enabled ? 'enabled' : 'disabled'}, {wf.trigger_type} -&gt; {wf.action_type})
                </span>{' '}
                {wf.name}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div style={{ height: 16 }} />

      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
          <h2 style={{ marginTop: 0 }}>API keys</h2>
          <Link className="btn" href="/dashboard/api-keys">
            Manage
          </Link>
        </div>
        {keyRows.length === 0 ? (
          <p className="muted">No API keys yet.</p>
        ) : (
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {keyRows.map((k) => (
              <li key={k.id}>
                <code>{k.key_prefix}</code>{' '}
                <span className="muted" style={{ fontSize: 12 }}>
                  ({k.status}
                  {k.last_used_at ? `, last used ${new Date(k.last_used_at).toLocaleString()}` : ''})
                </span>{' '}
                {k.name}
              </li>
            ))}
          </ul>
        )}
      </div>
    </main>
  );
}

