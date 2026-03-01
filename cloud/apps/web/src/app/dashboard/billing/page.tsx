import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { ensurePersonalOrg } from '@/lib/workspace/ensurePersonalOrg';
import UpgradeButton from './upgradeButton';

export const dynamic = 'force-dynamic';

const PLAN_ENTITLEMENTS_SELECT =
  'plan,projects_limit,bundle_retention_days,bundle_retention_max_versions,bundle_max_bytes,metrics_retention_days,metrics_max_bytes,api_rpm_limit,api_monthly_requests_limit,feature_automations,feature_private_plugins,feature_enterprise_sso,feature_audit_export' as const;

function monthBucketUtc(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}-01`;
}

export default async function Page(): Promise<React.ReactNode> {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user }
  } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const org = await ensurePersonalOrg({ supabase, userId: user.id });
  const { data: billing } = await supabase
    .from('billing_customers')
    .select('plan,status,current_period_end,updated_at')
    .eq('org_id', org.id)
    .maybeSingle();

  const status = String(billing?.status ?? 'inactive');
  const active =
    status === 'active' &&
    (!billing?.current_period_end || Date.parse(String(billing.current_period_end)) > Date.now());
  const effectivePlan = active ? String(billing?.plan ?? 'free') : 'free';

  const { data: entitlements } = await supabase
    .from('plan_entitlements')
    .select(PLAN_ENTITLEMENTS_SELECT)
    .eq('plan', effectivePlan)
    .maybeSingle();

  const month = monthBucketUtc(new Date());
  const { data: monthlyUsage } = await supabase
    .from('api_monthly_counters')
    .select('count,month_bucket')
    .eq('org_id', org.id)
    .eq('month_bucket', month)
    .maybeSingle();

  return (
    <main>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h1 style={{ margin: 0 }}>Billing</h1>
        <Link className="btn" href="/dashboard">
          Back
        </Link>
      </div>

      <div style={{ height: 16 }} />

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Current plan</h2>
        <div className="muted">
          plan: <code>{billing?.plan ?? 'free'}</code> · status:{' '}
          <code>{billing?.status ?? 'inactive'}</code>
          {billing?.current_period_end ? (
            <>
              {' '}
              · renews <code>{new Date(billing.current_period_end).toLocaleString()}</code>
            </>
          ) : null}
        </div>
        <div style={{ height: 12 }} />
        <UpgradeButton />
      </div>

      <div style={{ height: 16 }} />

      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ marginTop: 0 }}>Entitlements</h2>
          <Link className="btn" href="/dashboard/usage">
            Usage
          </Link>
        </div>
        {entitlements ? (
          <div className="muted">
            <div>
              projects: <code>{entitlements.projects_limit}</code>
            </div>
            <div>
              bundles: <code>{entitlements.bundle_retention_max_versions}</code> versions,{' '}
              <code>{entitlements.bundle_retention_days}</code> days, max{' '}
              <code>{entitlements.bundle_max_bytes}</code> bytes
            </div>
            <div>
              metrics: <code>{entitlements.metrics_retention_days}</code> days, max{' '}
              <code>{entitlements.metrics_max_bytes}</code> bytes
            </div>
            <div>
              api limits: <code>{entitlements.api_rpm_limit}</code> rpm,{' '}
              <code>{entitlements.api_monthly_requests_limit}</code>/month
            </div>
            <div>
              this month ({month}): <code>{monthlyUsage?.count ?? 0}</code> requests
            </div>
            <div style={{ height: 8 }} />
            <div>
              features: automations=<code>{String(entitlements.feature_automations)}</code>,
              private_plugins=
              <code>{String(entitlements.feature_private_plugins)}</code>, enterprise_sso=
              <code>{String(entitlements.feature_enterprise_sso)}</code>, audit_export=
              <code>{String(entitlements.feature_audit_export)}</code>
            </div>
          </div>
        ) : (
          <p className="muted">No entitlements configured.</p>
        )}
      </div>
    </main>
  );
}
