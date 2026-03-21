import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { ensurePersonalOrg } from '@/lib/workspace/ensurePersonalOrg';
import { readLocalControlPlaneData } from '@/lib/local/localTelemetry';

export const dynamic = 'force-dynamic';

function monthBucketUtc(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}-01`;
}

function safeNumber(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.floor(parsed)) : 0;
}

export default async function Page(): Promise<React.ReactNode> {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user }
  } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const org = await ensurePersonalOrg({ supabase, userId: user.id });
  const local = await readLocalControlPlaneData();
  const monthBucket = monthBucketUtc(new Date());

  const [
    { data: projects, error: projectsError },
    { data: runs, error: runsError },
    { data: usageAgg, error: usageAggError }
  ] = await Promise.all([
    supabase
      .from('projects')
      .select('id,name,created_at')
      .eq('org_id', org.id)
      .order('created_at', { ascending: false }),
    supabase
      .from('agent_runs')
      .select('id,project_id,requirement,status,model_provider,model_name,created_at')
      .eq('org_id', org.id)
      .order('created_at', { ascending: false })
      .limit(12),
    supabase
      .from('usage_events_v2')
      .select('input_tokens:input_tokens.sum(),output_tokens:output_tokens.sum(),request_count:request_count.sum()')
      .eq('org_id', org.id)
      .gte('occurred_at', `${monthBucket}T00:00:00.000Z`)
      .maybeSingle()
  ]);

  if (projectsError) throw new Error(projectsError.message);
  if (runsError) throw new Error(runsError.message);
  if (usageAggError) throw new Error(usageAggError.message);

  const requestCount = safeNumber((usageAgg as Record<string, unknown> | null)?.request_count);
  const inputTokens = safeNumber((usageAgg as Record<string, unknown> | null)?.input_tokens);
  const outputTokens = safeNumber((usageAgg as Record<string, unknown> | null)?.output_tokens);
  const monthlyTokens = inputTokens + outputTokens;

  return (
    <main className="page-shell">
      <section className="card card-elevated">
        <div className="section-head">
          <div>
            <div className="section-kicker">Control Plane</div>
            <h1 style={{ margin: 0 }}>Token intelligence for solo delivery</h1>
          </div>
          <div className="hero-actions">
            <Link className="btn" href="/dashboard/usage">
              Usage
            </Link>
            <Link className="btn" href="/dashboard/runs">
              Runs
            </Link>
            <Link className="btn btn-primary" href="/dashboard/projects/new">
              New project
            </Link>
          </div>
        </div>

        <div className="metric-grid">
          <div className="metric-card">
            <div className="metric-label">Cloud month</div>
            <div className="metric-value">{monthlyTokens.toLocaleString()}</div>
            <div className="metric-detail">
              {requestCount.toLocaleString()} requests in {monthBucket}
            </div>
          </div>
          <div className="metric-card">
            <div className="metric-label">Local savings</div>
            <div className="metric-value">
              {local ? local.totals.savings_tokens.toLocaleString() : 0}
            </div>
            <div className="metric-detail">tokens recoverable from recent local runs</div>
          </div>
          <div className="metric-card">
            <div className="metric-label">Imported sessions</div>
            <div className="metric-value">{local?.totals.imported_sessions ?? 0}</div>
            <div className="metric-detail">
              compare Claude/Codex/Copilot traces beside native ContextOS runs
            </div>
          </div>
          <div className="metric-card">
            <div className="metric-label">Provider mix</div>
            <div className="metric-value">{local?.provider_mix[0]?.provider ?? 'n/a'}</div>
            <div className="metric-detail">
              {local?.provider_mix.map((entry) => `${entry.provider} ${entry.count}`).join(' | ') ??
                'No local telemetry yet'}
            </div>
          </div>
        </div>
      </section>

      <section className="card">
        <div className="section-head">
          <div>
            <div className="section-kicker">Revenue Drivers</div>
            <h2>What makes this worth paying for</h2>
          </div>
        </div>
        <div className="feature-grid">
          <div className="feature-card">
            <h3>Spend visibility before execution</h3>
            <p>
              Preflight profiles show budget status, cached tokens, tool overhead, and risk before
              a run becomes expensive.
            </p>
          </div>
          <div className="feature-card">
            <h3>Imported external sessions</h3>
            <p>
              Teams can compare vendor tools against a single token and savings vocabulary instead
              of trusting each tool’s isolated metrics.
            </p>
          </div>
          <div className="feature-card">
            <h3>Localhost launch path</h3>
            <p>
              `cad doctor`, `cad local up --demo`, and `cad ui` turn the product into something a
              developer can install, understand, and buy in one sitting.
            </p>
          </div>
        </div>
      </section>

      <section className="card">
        <div className="section-head">
          <div>
            <div className="section-kicker">Recent Native Runs</div>
            <h2>Latest Cloud and local execution context</h2>
          </div>
        </div>
        {(runs ?? []).length === 0 ? (
          <p className="muted">No Cloud runs yet.</p>
        ) : (
          <div className="stack-list">
            {(runs ?? []).map((run) => (
              <div className="stack-item" key={run.id}>
                <div className="stack-title-row">
                  <Link href={`/dashboard/runs/${run.id}`}>
                    <code>{run.id}</code>
                  </Link>
                  <span className="pill">{run.status}</span>
                </div>
                <div className="muted">{run.requirement}</div>
                <div className="stack-meta">
                  {run.model_provider}:{run.model_name} | {new Date(run.created_at).toLocaleString()}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="card">
        <div className="section-head">
          <div>
            <div className="section-kicker">Imported Session History</div>
            <h2>Cross-tool telemetry</h2>
          </div>
          <Link className="btn" href="/dashboard/runs">
            Review runs
          </Link>
        </div>
        {!local || local.imported_sessions.length === 0 ? (
          <p className="muted">
            Import telemetry with <code>cad ingest --file ...</code> or seed demo data with{' '}
            <code>cad local up --demo</code>.
          </p>
        ) : (
          <div className="stack-list">
            {local.imported_sessions.map((session) => (
              <div className="stack-item" key={session.id}>
                <div className="stack-title-row">
                  <strong>{session.title}</strong>
                  <span className="pill">{session.source_type}</span>
                </div>
                <div className="muted">
                  {session.provider}:{session.model}
                </div>
                <div className="stack-meta">
                  {session.total_tokens.toLocaleString()} tokens | cached{' '}
                  {session.cached_tokens.toLocaleString()} |{' '}
                  {new Date(session.created_at).toLocaleString()}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="card">
        <div className="section-head">
          <div>
            <div className="section-kicker">Projects</div>
            <h2>Shippable workspaces</h2>
          </div>
        </div>
        {(projects ?? []).length === 0 ? (
          <p className="muted">No projects yet.</p>
        ) : (
          <div className="stack-list">
            {(projects ?? []).map((project) => (
              <div className="stack-item" key={project.id}>
                <div className="stack-title-row">
                  <Link href={`/dashboard/projects/${project.id}`}>{project.name}</Link>
                </div>
                <div className="stack-meta">{new Date(project.created_at).toLocaleString()}</div>
              </div>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
