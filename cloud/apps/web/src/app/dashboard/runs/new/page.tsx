import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { ensurePersonalOrg } from '@/lib/workspace/ensurePersonalOrg';
import NewRunForm from './newRunForm';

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

  const rows = (projects ?? []) as Array<{ id: string; name: string }>;

  return (
    <main>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h1 style={{ margin: 0 }}>New run</h1>
        <div className="row">
          <Link className="btn" href="/dashboard/runs">
            Back
          </Link>
        </div>
      </div>

      <div style={{ height: 16 }} />

      <div className="card">
        {rows.length === 0 ? (
          <p className="muted">Create a project first.</p>
        ) : (
          <NewRunForm projects={rows} />
        )}
      </div>
    </main>
  );
}
