import type { SupabaseClient } from '@supabase/supabase-js';

type OrgRow = { id: string; name: string; created_at: string };

export async function ensurePersonalOrg(options: {
  supabase: SupabaseClient;
  userId: string;
}): Promise<OrgRow> {
  const { data: memberships, error: membershipError } = await options.supabase
    .from('memberships')
    .select('org_id')
    .eq('user_id', options.userId)
    .limit(1);
  if (membershipError) throw new Error(membershipError.message);

  const membership = memberships?.[0];
  if (membership?.org_id) {
    const { data: org, error: orgError } = await options.supabase
      .from('orgs')
      .select('id,name,created_at')
      .eq('id', membership.org_id)
      .maybeSingle();
    if (orgError) throw new Error(orgError.message);
    if (org) return org;
  }

  const orgName = 'Personal';
  const { data: orgCreated, error: orgCreateError } = await options.supabase
    .from('orgs')
    .insert({ name: orgName })
    .select('id,name,created_at')
    .single();
  if (orgCreateError) throw new Error(orgCreateError.message);

  const { error: membershipCreateError } = await options.supabase.from('memberships').insert({
    org_id: orgCreated.id,
    user_id: options.userId,
    role: 'owner'
  });
  if (membershipCreateError) throw new Error(membershipCreateError.message);

  return orgCreated;
}
