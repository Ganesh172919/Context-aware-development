import { createHash } from 'crypto';
import { createAdminClient } from '../supabase/admin';
import { resolveOrgPlan, type PlanName, type PlanStatus } from './entitlements';

export type ApiAuthContext = {
  orgId: string;
  apiKeyId: string;
  plan: PlanName;
  planStatus: PlanStatus;
  scopes: string[];
  authSource: 'api_key' | 'session';
  userId?: string;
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
const DEFAULT_SCOPES = ['read', 'write'] as const;

function normalizeScopes(value: unknown): string[] {
  if (!Array.isArray(value)) return [...DEFAULT_SCOPES];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim().toLowerCase();
    if (!trimmed) continue;
    out.push(trimmed);
  }
  const unique = [...new Set(out)];
  return unique.length > 0 ? unique : [...DEFAULT_SCOPES];
}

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
        scopes: [...DEFAULT_SCOPES],
        last_used_at: new Date().toISOString()
      },
      { onConflict: 'id' }
    );
  } catch {
    // Best-effort for dev mode.
  }
  return DEV_KEY_ID;
}

async function ensureSessionApiKey(
  admin: ReturnType<typeof createAdminClient>,
  options: { orgId: string; userId: string }
): Promise<string> {
  const sessionMaterial = `session:${options.orgId}:${options.userId}`;
  const hashed = sha256Hex(sessionMaterial);
  const prefix = `ctxos_ss_${options.userId.replace(/-/g, '').slice(0, 8)}`;

  const { data, error } = await admin
    .from('api_keys')
    .upsert(
      {
        org_id: options.orgId,
        user_id: options.userId,
        name: 'Dashboard Session Key',
        key_prefix: prefix,
        hashed_key: hashed,
        status: 'active',
        scopes: [...DEFAULT_SCOPES],
        last_used_at: new Date().toISOString()
      },
      { onConflict: 'hashed_key' }
    )
    .select('id')
    .single();
  if (error) throw new Error(error.message);
  return String((data as { id?: unknown })?.id ?? '');
}

async function resolveSessionAuth(
  admin: ReturnType<typeof createAdminClient>
): Promise<ApiAuthContext | null> {
  const { createSupabaseServerClient } = await import('../supabase/server');
  const supabase = await createSupabaseServerClient();
  const {
    data: { user }
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: memberships, error: membershipError } = await admin
    .from('memberships')
    .select('org_id')
    .eq('user_id', user.id)
    .order('created_at', { ascending: true })
    .limit(1);
  if (membershipError) throw new Error(membershipError.message);

  const orgId = String(memberships?.[0]?.org_id ?? '').trim();
  if (orgId.length === 0) return null;

  const apiKeyId = await ensureSessionApiKey(admin, { orgId, userId: user.id });
  if (!apiKeyId) throw new Error('Failed to resolve session API key');

  const plan = await resolvePlan(admin, orgId);
  return {
    orgId,
    apiKeyId,
    plan: plan.plan,
    planStatus: plan.planStatus,
    scopes: [...DEFAULT_SCOPES],
    authSource: 'session',
    userId: user.id
  };
}

export async function requireApiAuth(
  request: Request,
  options?: {
    admin?: ReturnType<typeof createAdminClient>;
    requestId?: string;
    allowSessionAuth?: boolean;
  }
): Promise<ApiAuthContext> {
  const token = bearerToken(request);
  const admin = options?.admin ?? createAdminClient();

  if (!token) {
    if (options?.allowSessionAuth) {
      const sessionAuth = await resolveSessionAuth(admin);
      if (sessionAuth) return sessionAuth;
    }
    throw new Error('Missing Authorization: Bearer <api_key>');
  }

  const devMode = (process.env.CONTEXTOS_DEV_MODE ?? '').trim() === '1';
  if (devMode) {
    if (token !== 'dev') throw new Error('Unauthorized');
    const orgId =
      (process.env.CONTEXTOS_DEV_ORG_ID ?? '00000000-0000-0000-0000-000000000001').trim() ||
      '00000000-0000-0000-0000-000000000001';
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
    return {
      orgId,
      apiKeyId,
      plan: 'pro',
      planStatus: 'active',
      scopes: [...DEFAULT_SCOPES],
      authSource: 'api_key'
    };
  }

  const hashed = sha256Hex(token);
  const { data: keyRow, error } = await admin
    .from('api_keys')
    .select('id,org_id,user_id,status,scopes')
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
    planStatus: plan.planStatus,
    scopes: normalizeScopes((keyRow as { scopes?: unknown }).scopes),
    authSource: 'api_key',
    ...(keyRow.user_id ? { userId: keyRow.user_id } : {})
  };
}
