import { createHash } from 'node:crypto';
import { createAdminClient } from '../supabase/admin';
import { resolveOrgPlan, type PlanName, type PlanStatus } from './entitlements';

export type ApiAuthContext = {
  orgId: string;
  apiKeyId: string;
  plan: PlanName;
  planStatus: PlanStatus;
};

function sha256Hex(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function bearerToken(request: Request): string | null {
  const header = request.headers.get('authorization') ?? '';
  const match = header.match(/^Bearer\s+(.+)\s*$/i);
  return match?.[1]?.trim() || null;
}

async function resolvePlan(
  admin: ReturnType<typeof createAdminClient>,
  orgId: string
): Promise<{
  plan: PlanName;
  planStatus: PlanStatus;
}> {
  return await resolveOrgPlan(admin, orgId);
}

const DEV_KEY_ID = '00000000-0000-0000-0000-000000000002';

async function ensureDevApiKey(
  admin: ReturnType<typeof createAdminClient>,
  orgId: string
): Promise<string> {
  const hashed = sha256Hex('dev');
  try {
    await admin.from('api_keys').upsert(
      {
        id: DEV_KEY_ID,
        org_id: orgId,
        user_id: null,
        name: 'Dev API Key',
        key_prefix: 'ctxos_dev_',
        hashed_key: hashed,
        status: 'active',
        last_used_at: new Date().toISOString()
      },
      { onConflict: 'id' }
    );
  } catch {
    // Best-effort for dev mode.
  }
  return DEV_KEY_ID;
}

export async function requireApiAuth(
  request: Request,
  options?: { admin?: ReturnType<typeof createAdminClient>; requestId?: string }
): Promise<ApiAuthContext> {
  const token = bearerToken(request);
  if (!token) throw new Error('Missing Authorization: Bearer <api_key>');

  const devMode = (process.env.CONTEXTOS_DEV_MODE ?? '').trim() === '1';
  if (devMode) {
    if (token !== 'dev') throw new Error('Unauthorized');
    const orgId =
      (process.env.CONTEXTOS_DEV_ORG_ID ?? '00000000-0000-0000-0000-000000000001').trim() ||
      '00000000-0000-0000-0000-000000000001';
    const admin = options?.admin ?? createAdminClient();
    await admin.from('orgs').upsert({ id: orgId, name: 'Dev Org' }, { onConflict: 'id' });
    await admin.from('billing_customers').upsert(
      {
        org_id: orgId,
        plan: 'pro',
        status: 'active',
        current_period_end: null,
        updated_at: new Date().toISOString()
      },
      { onConflict: 'org_id' }
    );
    const apiKeyId = await ensureDevApiKey(admin, orgId);
    return { orgId, apiKeyId, plan: 'pro', planStatus: 'active' };
  }

  const admin = options?.admin ?? createAdminClient();
  const hashed = sha256Hex(token);
  const { data: keyRow, error } = await admin
    .from('api_keys')
    .select('id,org_id,status')
    .eq('hashed_key', hashed)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!keyRow || keyRow.status !== 'active') throw new Error('Unauthorized');

  // Best-effort last-used update.
  void (async () => {
    try {
      await admin
        .from('api_keys')
        .update({ last_used_at: new Date().toISOString() })
        .eq('id', keyRow.id);
    } catch {
      // ignore
    }
  })();

  const plan = await resolvePlan(admin, keyRow.org_id);
  return {
    orgId: keyRow.org_id,
    apiKeyId: keyRow.id,
    plan: plan.plan,
    planStatus: plan.planStatus
  };
}
