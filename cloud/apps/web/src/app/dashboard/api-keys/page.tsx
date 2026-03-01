import { redirect } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { ensurePersonalOrg } from '@/lib/workspace/ensurePersonalOrg';
import ApiKeyForm from './apiKeyForm';

export const dynamic = 'force-dynamic';

export default async function Page(): Promise<React.ReactNode> {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user }
  } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const org = await ensurePersonalOrg({ supabase, userId: user.id });
  const { data: keys, error } = await supabase
    .from('api_keys')
    .select('id,name,key_prefix,created_at,last_used_at,status')
    .eq('org_id', org.id)
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);

  return (
    <main>
      <div className="card">
        <h1 style={{ marginTop: 0 }}>API keys</h1>
        <p className="muted">
          Use a key with <code>cad cloud login --api-key ...</code>. Keys are shown only once at
          creation time.
        </p>
        <ApiKeyForm orgId={org.id} />
      </div>

      <div style={{ height: 16 }} />

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Existing keys</h2>
        {keys.length === 0 ? (
          <p className="muted">No keys yet.</p>
        ) : (
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {keys.map((k) => (
              <li key={k.id}>
                <code>{k.key_prefix}</code> — {k.name}{' '}
                <span className="muted" style={{ fontSize: 12 }}>
                  ({k.status}, created {new Date(k.created_at).toLocaleString()}
                  {k.last_used_at ? `, last used ${new Date(k.last_used_at).toLocaleString()}` : ''}
                  )
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </main>
  );
}
