import { redirect } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { ensurePersonalOrg } from '@/lib/workspace/ensurePersonalOrg';
import NewProjectForm from './newProjectForm';

export const dynamic = 'force-dynamic';

export default async function Page(): Promise<React.ReactNode> {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user }
  } = await supabase.auth.getUser();
  if (!user) redirect('/login');
  await ensurePersonalOrg({ supabase, userId: user.id });

  return (
    <main>
      <div className="card">
        <h1 style={{ marginTop: 0 }}>New project</h1>
        <NewProjectForm />
      </div>
    </main>
  );
}
