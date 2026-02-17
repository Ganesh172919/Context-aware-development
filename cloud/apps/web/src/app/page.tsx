import Link from 'next/link';
import WaitlistForm from './waitlistForm';

export default function Page(): React.ReactNode {
  return (
    <main>
      <div className="card">
        <h1 style={{ marginTop: 0 }}>ContextOS Cloud</h1>
        <p className="muted" style={{ lineHeight: 1.5 }}>
          Cloud sync + dashboard for <code>cad</code> — keep context, decisions, invariants, and
          metrics portable across devices.
        </p>
        <div className="row" style={{ marginTop: 12 }}>
          <Link className="btn" href="/login">
            Sign in
          </Link>
          <a className="btn" href="/api/v1/ping">
            API ping
          </a>
        </div>
      </div>

      <div style={{ height: 16 }} />

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Founders pricing</h2>
        <p className="muted" style={{ marginBottom: 0 }}>
          Pro (Solo): $19/month (or $190/year). Team and API plans coming next.
        </p>
      </div>

      <div style={{ height: 16 }} />

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Waitlist</h2>
        <p className="muted">Get updates as Cloud features ship.</p>
        <WaitlistForm />
      </div>
    </main>
  );
}
