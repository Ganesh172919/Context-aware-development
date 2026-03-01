import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { ensurePersonalOrg } from '@/lib/workspace/ensurePersonalOrg';
import ArtifactViewerClient from '../artifactViewerClient';

export const dynamic = 'force-dynamic';

function clampAttempt(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 1;
  return Math.max(1, Math.min(20, Math.floor(n)));
}

export default async function Page(props: {
  params: Promise<{ runId: string }>;
  searchParams: Promise<{ attempt?: string }>;
}): Promise<React.ReactNode> {
  const { runId } = await props.params;
  const { attempt: attemptRaw } = await props.searchParams;

  const supabase = await createSupabaseServerClient();
  const {
    data: { user }
  } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const org = await ensurePersonalOrg({ supabase, userId: user.id });
  const { data: run, error } = await supabase
    .from('agent_runs')
    .select('id,org_id,attempts,result,status')
    .eq('id', runId)
    .eq('org_id', org.id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!run) redirect('/dashboard/runs');

  const result = (run as any).result ?? null;
  const defaultAttempt = clampAttempt(result?.attempt ?? (run as any).attempts ?? 1);
  const attempt = attemptRaw ? clampAttempt(attemptRaw) : defaultAttempt;

  return (
    <main>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h1 style={{ margin: 0 }}>Evidence</h1>
        <div className="row">
          <Link className="btn" href={`/dashboard/runs/${encodeURIComponent(runId)}`}>
            Back
          </Link>
        </div>
      </div>

      <div style={{ height: 16 }} />

      <div className="card">
        <ArtifactViewerClient runId={runId} kind="evidence.json" attempt={attempt} />
      </div>
    </main>
  );
}
