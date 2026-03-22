import Link from 'next/link';
import WaitlistForm from './waitlistForm';
import { readLocalControlPlaneData } from '@/lib/local/localTelemetry';
import { isLocalLiteMode } from '@/lib/local/backend';

export default async function Page(): Promise<React.ReactNode> {
  const local = await readLocalControlPlaneData();
  const liteMode = isLocalLiteMode();

  return (
    <main className="page-shell">
      <section className="hero">
        <div className="eyebrow">CLI-first token intelligence</div>
        <h1>Control token burn across local agents, imported sessions, and Cloud history.</h1>
        <p className="hero-copy">
          ContextOS turns agent runs into measurable operating data: retrieval scope, prompt
          overhead, cache reuse, MCP/tool cost, and savings opportunities. It stays local-first and
          still gives you a Cloud control plane when you want it.
        </p>
        <div className="hero-actions">
          <Link className="btn btn-primary" href={liteMode ? '/dashboard' : '/login'}>
            Open Dashboard
          </Link>
          <a className="btn" href="/api/v1/ping">
            API ping
          </a>
        </div>
        <div className="metric-grid">
          <div className="metric-card">
            <div className="metric-label">Solo Pro</div>
            <div className="metric-value">$19/mo</div>
            <div className="metric-detail">$190/year annual option</div>
          </div>
          <div className="metric-card">
            <div className="metric-label">Local-first</div>
            <div className="metric-value">0 lock-in</div>
            <div className="metric-detail">CLI and SDK stay the source of truth</div>
          </div>
          <div className="metric-card">
            <div className="metric-label">Visible tokens</div>
            <div className="metric-value">
              {local ? local.totals.total_tokens.toLocaleString() : 'Run cad ui'}
            </div>
            <div className="metric-detail">
              {local
                ? `across ${local.totals.recent_runs} runs and ${local.totals.imported_sessions} imports`
                : 'Bring native and external sessions into one control plane'}
            </div>
          </div>
          <div className="metric-card">
            <div className="metric-label">Open queue</div>
            <div className="metric-value">{local?.recommendation_queue.open ?? 0}</div>
            <div className="metric-detail">
              {local
                ? `${local.recommendation_queue.estimated_token_savings.toLocaleString()} tokens ready to recover`
                : 'Persist optimization advice across runs'}
            </div>
          </div>
        </div>
      </section>

      <section className="card card-elevated">
        <div className="section-head">
          <div>
            <div className="section-kicker">What you get</div>
            <h2>Token governance for real workflows</h2>
          </div>
        </div>
        <div className="feature-grid">
          <div className="feature-card">
            <h3>Retrieve only what matters</h3>
            <p>
              Budget-aware packaging plus runtime/code supplements for token hotspot analysis,
              rather than generic context alone.
            </p>
          </div>
          <div className="feature-card">
            <h3>Profile before you spend</h3>
            <p>
              See budget pressure, prompt fingerprints, cache hints, tool overhead, and waste
              drivers before you launch a run.
            </p>
          </div>
          <div className="feature-card">
            <h3>Import other agent sessions</h3>
            <p>
              Bring Claude Code, Codex CLI, Copilot CLI, or custom JSON telemetry into the same
              optimization model.
            </p>
          </div>
        </div>
      </section>

      {local ? (
        <section className="card">
          <div className="section-head">
            <div>
              <div className="section-kicker">Live Local Snapshot</div>
              <h2>Current localhost signal</h2>
            </div>
          </div>
          <div className="metric-grid">
            <div className="metric-card">
              <div className="metric-label">Recent runs</div>
              <div className="metric-value">{local.totals.recent_runs}</div>
              <div className="metric-detail">
                {local.totals.savings_tokens.toLocaleString()} tokens flagged as recoverable
              </div>
            </div>
            <div className="metric-card">
              <div className="metric-label">Imported sessions</div>
              <div className="metric-value">{local.totals.imported_sessions}</div>
              <div className="metric-detail">
                {local.totals.cached_tokens.toLocaleString()} cached tokens already detected
              </div>
            </div>
            <div className="metric-card">
              <div className="metric-label">Provider mix</div>
              <div className="metric-value">{local.provider_mix[0]?.provider ?? 'n/a'}</div>
              <div className="metric-detail">
                {local.provider_mix.map((entry) => `${entry.provider} ${entry.count}`).join(' | ')}
              </div>
            </div>
            <div className="metric-card">
              <div className="metric-label">Local mode</div>
              <div className="metric-value">{local.stack.mode}</div>
              <div className="metric-detail">
                backend {local.stack.backend} | processes {local.stack.process_count}
              </div>
            </div>
          </div>
        </section>
      ) : null}

      <section className="card">
        <div className="section-head">
          <div>
            <div className="section-kicker">Launch Path</div>
            <h2>Zero-intervention localhost flow</h2>
          </div>
        </div>
        <div className="code-list">
          <code>cad doctor --local-stack</code>
          <code>cad local up --lite --demo</code>
          <code>cad ui --interactive</code>
          <code>cad optimize compare --before &lt;run&gt; --after &lt;run&gt;</code>
        </div>
      </section>

      <section className="card">
        <div className="section-head">
          <div>
            <div className="section-kicker">Waitlist</div>
            <h2>Get launch updates</h2>
          </div>
        </div>
        <WaitlistForm />
      </section>
    </main>
  );
}
