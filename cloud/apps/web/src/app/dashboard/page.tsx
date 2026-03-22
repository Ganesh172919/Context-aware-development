import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { ensurePersonalOrg } from '@/lib/workspace/ensurePersonalOrg';
import { readLocalControlPlaneData } from '@/lib/local/localTelemetry';
import { isLocalLiteMode } from '@/lib/local/backend';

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

function renderLiteDashboard(local: Awaited<ReturnType<typeof readLocalControlPlaneData>>) {
  return (
    <main className="page-shell">
      <section className="card card-elevated">
        <div className="section-head">
          <div>
            <div className="section-kicker">Lite Dashboard</div>
            <h1 style={{ margin: 0 }}>Local token intelligence without Supabase</h1>
          </div>
          <div className="hero-actions">
            <Link className="btn" href="/">
              Home
            </Link>
            <a className="btn btn-primary" href="/api/v1/ping">
              API ping
            </a>
          </div>
        </div>

        <div className="metric-grid">
          <div className="metric-card">
            <div className="metric-label">Recent runs</div>
            <div className="metric-value">{local?.totals.recent_runs ?? 0}</div>
            <div className="metric-detail">runtime traces loaded from .cad/runs</div>
          </div>
          <div className="metric-card">
            <div className="metric-label">Recoverable tokens</div>
            <div className="metric-value">
              {(local?.recommendation_queue.estimated_token_savings ?? 0).toLocaleString()}
            </div>
            <div className="metric-detail">open queue items waiting for action</div>
          </div>
          <div className="metric-card">
            <div className="metric-label">Imported sessions</div>
            <div className="metric-value">{local?.totals.imported_sessions ?? 0}</div>
            <div className="metric-detail">Claude, Codex, Copilot, Cursor, or custom JSON</div>
          </div>
          <div className="metric-card">
            <div className="metric-label">Local stack</div>
            <div className="metric-value">{local?.stack.mode ?? 'lite'}</div>
            <div className="metric-detail">
              backend {local?.stack.backend ?? 'lite'} | processes {local?.stack.process_count ?? 0}
            </div>
          </div>
        </div>
      </section>

      <section className="card">
        <div className="section-head">
          <div>
            <div className="section-kicker">Recommendation Queue</div>
            <h2>What to do next</h2>
          </div>
        </div>
        {!local || local.recommendation_queue.items.length === 0 ? (
          <p className="muted">No open recommendations yet. Run `cad agent local run` or `cad ingest`.</p>
        ) : (
          <div className="stack-list">
            {local.recommendation_queue.items.map((item) => (
              <div className="stack-item" key={item.id}>
                <div className="stack-title-row">
                  <strong>{item.title}</strong>
                  <span className="pill">{item.impact}</span>
                </div>
                <div className="muted">
                  {item.source_kind}:{item.source_id}
                </div>
                <div className="stack-meta">
                  {item.estimated_token_savings.toLocaleString()} tokens | $
                  {item.estimated_cost_savings_usd.toFixed(4)}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="card">
        <div className="section-head">
          <div>
            <div className="section-kicker">Cost Profiles</div>
            <h2>Execution defaults</h2>
          </div>
        </div>
        {!local ? (
          <p className="muted">No local project root configured.</p>
        ) : (
          <div className="stack-list">
            {local.cost_policy.profiles.map((profile) => (
              <div className="stack-item" key={profile.name}>
                <div className="stack-title-row">
                  <strong>{profile.name}</strong>
                  <span className="pill">
                    {profile.name === local.cost_policy.default_profile ? 'default' : 'profile'}
                  </span>
                </div>
                <div className="muted">{profile.description}</div>
                <div className="stack-meta">
                  {profile.model_preference} | tokens {profile.budget_tokens ?? 'n/a'} | usd{' '}
                  {profile.budget_usd ?? 'n/a'} | hard_stop {String(profile.hard_stop)}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="card">
        <div className="section-head">
          <div>
            <div className="section-kicker">Recent Runs</div>
            <h2>Native local execution</h2>
          </div>
        </div>
        {!local || local.recent_runs.length === 0 ? (
          <p className="muted">No local runs yet.</p>
        ) : (
          <div className="stack-list">
            {local.recent_runs.map((run) => (
              <div className="stack-item" key={run.id}>
                <div className="stack-title-row">
                  <strong>{run.requirement}</strong>
                  <span className="pill">{run.status}</span>
                </div>
                <div className="muted">
                  {run.provider}:{run.model}
                </div>
                <div className="stack-meta">
                  {run.total_tokens.toLocaleString()} tokens | savings {run.savings_tokens.toLocaleString()} |{' '}
                  {new Date(run.created_at).toLocaleString()}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}

export default async function Page(): Promise<React.ReactNode> {
  const local = await readLocalControlPlaneData();
  if (isLocalLiteMode()) {
    return renderLiteDashboard(local);
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user }
  } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const org = await ensurePersonalOrg({ supabase, userId: user.id });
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
          <div className="metric-card">
            <div className="metric-label">Open queue</div>
            <div className="metric-value">{local?.recommendation_queue.open ?? 0}</div>
            <div className="metric-detail">
              {local
                ? `${local.recommendation_queue.estimated_token_savings.toLocaleString()} tokens recoverable`
                : 'No local telemetry yet'}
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
