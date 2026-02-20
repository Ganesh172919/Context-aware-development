import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createAdminClient } from '../supabase/admin';

export type RunnerAuthContext = {
  orgId: string;
  runnerId: string;
  projectId: string | null;
  runnerTokenId: string;
};

function sha256Hex(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function bearerToken(request: Request): string | null {
  const header = request.headers.get('authorization') ?? '';
  const match = header.match(/^Bearer\s+(.+)\s*$/i);
  return match?.[1]?.trim() || null;
}

export async function requireRunnerAuth(
  request: Request,
  options?: { admin?: SupabaseClient }
): Promise<RunnerAuthContext> {
  const token = bearerToken(request);
  if (!token) throw new Error('Missing Authorization: Bearer <runner_token>');

  const admin = options?.admin ?? createAdminClient();
  const hashed = sha256Hex(token);

  const { data, error } = await admin
    .from('runner_tokens')
    .select('id,status,runner:runners(id,org_id,project_id,status)')
    .eq('hashed_token', hashed)
    .maybeSingle();
  if (error) throw new Error(error.message);

  const tokenRow = data as {
    id: string;
    status: string;
    runner: { id: string; org_id: string; project_id: string | null; status: string } | null;
  } | null;
  if (!tokenRow || tokenRow.status !== 'active') throw new Error('Unauthorized');
  if (!tokenRow.runner || tokenRow.runner.status !== 'active') throw new Error('Unauthorized');

  // Best-effort last-used update.
  void (async () => {
    try {
      await admin
        .from('runner_tokens')
        .update({ last_used_at: new Date().toISOString() })
        .eq('id', tokenRow.id);
    } catch {
      // ignore
    }
  })();

  return {
    orgId: tokenRow.runner.org_id,
    runnerId: tokenRow.runner.id,
    projectId: tokenRow.runner.project_id,
    runnerTokenId: tokenRow.id
  };
}
