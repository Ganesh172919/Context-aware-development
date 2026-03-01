import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { ensurePersonalOrg } from '@/lib/workspace/ensurePersonalOrg';

export const dynamic = 'force-dynamic';

export default async function Page(): Promise<React.ReactNode> {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user }
  } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const org = await ensurePersonalOrg({ supabase, userId: user.id });
  const { data: projects, error } = await supabase
    .from('projects')
    .select('id,name,created_at')
    .eq('org_id', org.id)
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);

  return (
    <main>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h1 style={{ margin: 0 }}>Dashboard</h1>
        <div className="row">
          <Link className="btn" href="/dashboard/usage">
            Usage
          </Link>
          <Link className="btn" href="/dashboard/runs">
            Runs
          </Link>
          <Link className="btn" href="/dashboard/billing">
            Billing
          </Link>
          <Link className="btn" href="/dashboard/api-keys">
            API keys
          </Link>
          <Link className="btn" href="/dashboard/projects/new">
            New project
          </Link>
        </div>
      </div>

      <div style={{ height: 16 }} />

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Projects</h2>
        {projects.length === 0 ? (
          <p className="muted">No projects yet.</p>
        ) : (
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {projects.map((p) => (
              <li key={p.id}>
                <Link href={`/dashboard/projects/${p.id}`}>{p.name}</Link>{' '}
                <span className="muted" style={{ fontSize: 12 }}>
                  ({new Date(p.created_at).toLocaleString()})
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </main>
  );
}
