import type { SupabaseClient } from '@supabase/supabase-js';

export type PlanName = 'free' | 'pro' | 'team' | 'enterprise';
export type PlanStatus = 'active' | 'inactive';

export type PlanEntitlementsRow = {
  plan: string;
  projects_limit: number;
  bundle_retention_days: number;
  bundle_retention_max_versions: number;
  bundle_max_bytes: number;
  metrics_retention_days: number;
  metrics_max_bytes: number;
  api_rpm_limit: number;
  api_monthly_requests_limit: number;
  feature_automations: boolean;
  feature_private_plugins: boolean;
  feature_enterprise_sso: boolean;
  feature_audit_export: boolean;
  agent_runs_monthly_limit: number;
  token_input_monthly_limit: number;
  token_output_monthly_limit: number;
  plugin_publish_monthly_limit: number;
  feature_public_plugins: boolean;
  feature_agent_runs: boolean;
  feature_recommendations: boolean;
};

const PLAN_ENTITLEMENTS_SELECT =
  'plan,projects_limit,bundle_retention_days,bundle_retention_max_versions,bundle_max_bytes,metrics_retention_days,metrics_max_bytes,api_rpm_limit,api_monthly_requests_limit,feature_automations,feature_private_plugins,feature_enterprise_sso,feature_audit_export,agent_runs_monthly_limit,token_input_monthly_limit,token_output_monthly_limit,plugin_publish_monthly_limit,feature_public_plugins,feature_agent_runs,feature_recommendations' as const;

export type Entitlements = {
  plan: PlanName;
  planStatus: PlanStatus;
  limits: {
    projects: number;
    bundleRetentionDays: number;
    bundleRetentionMaxVersions: number;
    bundleMaxBytes: number;
    metricsRetentionDays: number;
    metricsMaxBytes: number;
    apiRpm: number;
    apiMonthlyRequests: number;
    agentRunsMonthly: number;
    tokenInputMonthly: number;
    tokenOutputMonthly: number;
    pluginPublishMonthly: number;
  };
  features: {
    automations: boolean;
    privatePlugins: boolean;
    enterpriseSso: boolean;
    auditExport: boolean;
    publicPlugins: boolean;
    agentRuns: boolean;
    recommendations: boolean;
  };
};

const FALLBACK_ENTITLEMENTS: Record<PlanName, Entitlements['limits'] & Entitlements['features']> = {
  free: {
    projects: 1,
    bundleRetentionDays: 30,
    bundleRetentionMaxVersions: 10,
    bundleMaxBytes: 10 * 1024 * 1024,
    metricsRetentionDays: 30,
    metricsMaxBytes: 1 * 1024 * 1024,
    apiRpm: 60,
    apiMonthlyRequests: 10_000,
    agentRunsMonthly: 25,
    tokenInputMonthly: 1_000_000,
    tokenOutputMonthly: 300_000,
    pluginPublishMonthly: 1,
    automations: false,
    privatePlugins: false,
    enterpriseSso: false,
    auditExport: false,
    publicPlugins: false,
    agentRuns: false,
    recommendations: false
  },
  pro: {
    projects: 5,
    bundleRetentionDays: 180,
    bundleRetentionMaxVersions: 200,
    bundleMaxBytes: 50 * 1024 * 1024,
    metricsRetentionDays: 180,
    metricsMaxBytes: 2 * 1024 * 1024,
    apiRpm: 600,
    apiMonthlyRequests: 200_000,
    agentRunsMonthly: 1_000,
    tokenInputMonthly: 20_000_000,
    tokenOutputMonthly: 6_000_000,
    pluginPublishMonthly: 20,
    automations: true,
    privatePlugins: true,
    enterpriseSso: false,
    auditExport: true,
    publicPlugins: true,
    agentRuns: true,
    recommendations: true
  },
  team: {
    projects: 10,
    bundleRetentionDays: 365,
    bundleRetentionMaxVersions: 1000,
    bundleMaxBytes: 100 * 1024 * 1024,
    metricsRetentionDays: 365,
    metricsMaxBytes: 5 * 1024 * 1024,
    apiRpm: 2000,
    apiMonthlyRequests: 750_000,
    agentRunsMonthly: 2_500,
    tokenInputMonthly: 50_000_000,
    tokenOutputMonthly: 15_000_000,
    pluginPublishMonthly: 50,
    automations: true,
    privatePlugins: true,
    enterpriseSso: false,
    auditExport: true,
    publicPlugins: true,
    agentRuns: true,
    recommendations: true
  },
  enterprise: {
    projects: 1000,
    bundleRetentionDays: 3650,
    bundleRetentionMaxVersions: 5000,
    bundleMaxBytes: 500 * 1024 * 1024,
    metricsRetentionDays: 3650,
    metricsMaxBytes: 10 * 1024 * 1024,
    apiRpm: 6000,
    apiMonthlyRequests: 5_000_000,
    agentRunsMonthly: 25_000,
    tokenInputMonthly: 250_000_000,
    tokenOutputMonthly: 75_000_000,
    pluginPublishMonthly: 500,
    automations: true,
    privatePlugins: true,
    enterpriseSso: true,
    auditExport: true,
    publicPlugins: true,
    agentRuns: true,
    recommendations: true
  }
};

function asPlanName(value: string | null | undefined): PlanName {
  const normalized = (value ?? '').trim().toLowerCase();
  if (normalized === 'enterprise') return 'enterprise';
  if (normalized === 'team') return 'team';
  if (normalized === 'pro') return 'pro';
  return 'free';
}

export async function resolveOrgPlan(
  admin: SupabaseClient,
  orgId: string
): Promise<{ plan: PlanName; planStatus: PlanStatus }> {
  const { data, error } = await admin
    .from('billing_customers')
    .select('plan,status,current_period_end')
    .eq('org_id', orgId)
    .maybeSingle();
  if (error) throw new Error(error.message);

  const status = String(data?.status ?? 'inactive').trim().toLowerCase();
  const periodEndRaw = data?.current_period_end ? String(data.current_period_end) : '';
  const periodEndMs = periodEndRaw ? Date.parse(periodEndRaw) : NaN;

  // Align with worker dunning grace defaults (see billingDunning processor).
  const GRACE_DAYS = 7;
  const GRACE_MS = GRACE_DAYS * 24 * 60 * 60 * 1000;
  const nowMs = Date.now();

  const withinPaidWindow = !periodEndRaw
    ? true
    : Number.isFinite(periodEndMs) && periodEndMs > nowMs;

  const withinGraceWindow =
    Number.isFinite(periodEndMs) && periodEndMs + GRACE_MS > nowMs;

  const active =
    (status === 'active' && withinPaidWindow) ||
    (status === 'past_due' && (withinPaidWindow || withinGraceWindow));

  if (!active) return { plan: 'free', planStatus: 'inactive' };
  return { plan: asPlanName(String(data?.plan ?? 'free')), planStatus: 'active' };
}

export async function resolveEntitlements(
  admin: SupabaseClient,
  orgId: string,
  planHint?: { plan: PlanName; planStatus: PlanStatus }
): Promise<Entitlements> {
  const planInfo = planHint ?? (await resolveOrgPlan(admin, orgId));
  const effectivePlan = planInfo.planStatus === 'active' ? planInfo.plan : 'free';

  const { data, error } = await admin
    .from('plan_entitlements')
    .select(PLAN_ENTITLEMENTS_SELECT)
    .eq('plan', effectivePlan)
    .maybeSingle();
  if (error) throw new Error(error.message);

  const fallback = FALLBACK_ENTITLEMENTS[effectivePlan];

  const limits = {
    projects: Number(data?.projects_limit ?? fallback.projects),
    bundleRetentionDays: Number(data?.bundle_retention_days ?? fallback.bundleRetentionDays),
    bundleRetentionMaxVersions: Number(
      data?.bundle_retention_max_versions ?? fallback.bundleRetentionMaxVersions
    ),
    bundleMaxBytes: Number(data?.bundle_max_bytes ?? fallback.bundleMaxBytes),
    metricsRetentionDays: Number(data?.metrics_retention_days ?? fallback.metricsRetentionDays),
    metricsMaxBytes: Number(data?.metrics_max_bytes ?? fallback.metricsMaxBytes),
    apiRpm: Number(data?.api_rpm_limit ?? fallback.apiRpm),
    apiMonthlyRequests: Number(data?.api_monthly_requests_limit ?? fallback.apiMonthlyRequests),
    agentRunsMonthly: Number(data?.agent_runs_monthly_limit ?? fallback.agentRunsMonthly),
    tokenInputMonthly: Number(data?.token_input_monthly_limit ?? fallback.tokenInputMonthly),
    tokenOutputMonthly: Number(data?.token_output_monthly_limit ?? fallback.tokenOutputMonthly),
    pluginPublishMonthly: Number(
      data?.plugin_publish_monthly_limit ?? fallback.pluginPublishMonthly
    )
  };

  const features = {
    automations: Boolean(data?.feature_automations ?? fallback.automations),
    privatePlugins: Boolean(data?.feature_private_plugins ?? fallback.privatePlugins),
    enterpriseSso: Boolean(data?.feature_enterprise_sso ?? fallback.enterpriseSso),
    auditExport: Boolean(data?.feature_audit_export ?? fallback.auditExport),
    publicPlugins: Boolean(data?.feature_public_plugins ?? fallback.publicPlugins),
    agentRuns: Boolean(data?.feature_agent_runs ?? fallback.agentRuns),
    recommendations: Boolean(data?.feature_recommendations ?? fallback.recommendations)
  };

  return {
    plan: planInfo.plan,
    planStatus: planInfo.planStatus,
    limits,
    features
  };
}
