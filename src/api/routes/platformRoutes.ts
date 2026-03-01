/**
 * Platform API Routes — REST API handlers for all platform modules.
 *
 * Centralized route definitions connecting all SaaS platform modules
 * to HTTP endpoints. Designed for integration with any Node.js HTTP framework.
 */

import { getServiceContainer } from '../../core/container/serviceContainer.js';
import { getConfigVault } from '../../core/config/configVault.js';
import { getTenantIsolationEngine, type ResourceQuotas, type TenantTier } from '../../core/tenant/tenantIsolation.js';
import { getRateGovernor } from '../../core/rateLimit/rateGovernor.js';
import { getApiMonetizationPipeline } from '../../billing/apiMonetization.js';
import { getRevenueDashboardEngine } from '../../billing/revenueDashboard.js';
import { getOnboardingEngine } from '../../billing/enterpriseOnboarding.js';
import { getAdminPanel } from '../../admin/controlPanel.js';
import { getDeveloperPortal } from '../portal/developerPortal.js';
import { getViralLoopEngine } from '../../analytics/viralLoopEngine.js';
import { getJobProcessor } from '../../queue/jobProcessor.js';
import { getEventBus } from '../../core/events/eventBus.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface RouteContext {
  method: string;
  path: string;
  params: Record<string, string>;
  query: Record<string, string>;
  body: unknown;
  headers: Record<string, string>;
  tenantId?: string;
  userId?: string;
}

export interface RouteResponse {
  status: number;
  body: unknown;
  headers?: Record<string, string>;
}

export type RouteHandler = (ctx: RouteContext) => Promise<RouteResponse>;

export interface RouteDefinition {
  method: string;
  path: string;
  handler: RouteHandler;
  auth: boolean;
  rateLimit?: string;
  description: string;
}

// ---------------------------------------------------------------------------
// Helper
// ---------------------------------------------------------------------------

function ok(body: unknown): RouteResponse { return { status: 200, body }; }
function created(body: unknown): RouteResponse { return { status: 201, body }; }
function badRequest(msg: string): RouteResponse { return { status: 400, body: { error: msg } }; }
function notFound(msg: string): RouteResponse { return { status: 404, body: { error: msg } }; }

// ---------------------------------------------------------------------------
// Route Definitions
// ---------------------------------------------------------------------------

export function getPlatformRoutes(): RouteDefinition[] {
  return [
    // --- System ---
    { method: 'GET', path: '/api/v2/health', auth: false, description: 'System health', handler: async () => {
      const admin = getAdminPanel();
      return ok(admin.getSystemOverview());
    }},

    { method: 'GET', path: '/api/v2/config', auth: true, description: 'Get config (masked)', handler: async () => {
      return ok(getConfigVault().getMasked());
    }},

    // --- Tenants ---
    { method: 'POST', path: '/api/v2/tenants', auth: true, description: 'Create tenant', handler: async (ctx) => {
      const body = ctx.body as Record<string, string | undefined>;
      const name = body.name;
      const ownerId = body.ownerId;
      const tierRaw = body.tier;
      const customDomain = body.customDomain;
      const region = body.region;

      if (!name || !ownerId) return badRequest('name, ownerId required');

      const allowedTiers = new Set<TenantTier>(['free', 'pro', 'team', 'enterprise']);
      const tier: TenantTier = allowedTiers.has(tierRaw as TenantTier) ? (tierRaw as TenantTier) : 'free';

      const tenant = await getTenantIsolationEngine().provisionTenant({
        name,
        tier,
        ownerId,
        ...(customDomain !== undefined && { customDomain }),
        ...(region !== undefined && { region }),
        metadata: {},
      });
      return created(tenant);
    }},

    { method: 'GET', path: '/api/v2/tenants', auth: true, description: 'List tenants', handler: async (ctx) => {
      const tierRaw = ctx.query.tier as string | undefined;
      const allowedTiers = new Set<TenantTier>(['free', 'pro', 'team', 'enterprise']);
      const tier = allowedTiers.has(tierRaw as TenantTier) ? (tierRaw as TenantTier) : undefined;
      return ok(getTenantIsolationEngine().listTenants(tier ? { tier } : undefined));
    }},

    { method: 'GET', path: '/api/v2/tenants/:id', auth: true, description: 'Get tenant', handler: async (ctx) => {
      const id = ctx.params.id;
      if (!id) return badRequest('id required');
      const t = getTenantIsolationEngine().getTenant(id);
      return t ? ok(t) : notFound('Tenant not found');
    }},

    { method: 'GET', path: '/api/v2/tenants/:id/usage', auth: true, description: 'Tenant usage', handler: async (ctx) => {
      const id = ctx.params.id;
      if (!id) return badRequest('id required');
      const t = getTenantIsolationEngine().getTenant(id);
      return t ? ok(t.resourceUsage) : notFound('Tenant not found');
    }},

    { method: 'POST', path: '/api/v2/tenants/:id/quota-check', auth: true, description: 'Check quota', handler: async (ctx) => {
      const { resource } = ctx.body as Record<string, string>;
      if (!resource) return badRequest('resource required');
      const id = ctx.params.id;
      if (!id) return badRequest('id required');

      const alias: Record<string, keyof ResourceQuotas> = {
        maxApiCallsPerHour: 'maxApiRequestsPerMonth',
      };
      const key = (alias[resource] ?? resource) as keyof ResourceQuotas;
      const allowedKeys: Array<keyof ResourceQuotas> = [
        'maxStorageBytes',
        'maxApiRequestsPerMonth',
        'maxAgentRunsPerDay',
        'maxContextUnits',
        'maxPlugins',
        'maxWebhooks',
        'maxCustomDomains',
      ];
      if (!allowedKeys.includes(key)) return badRequest('invalid resource');

      return ok(getTenantIsolationEngine().checkQuota(id, key));
    }},

    { method: 'GET', path: '/api/v2/tenants/analytics', auth: true, description: 'Tenant analytics', handler: async () => {
      const tenants = getTenantIsolationEngine().listTenants();
      const byTier: Record<string, number> = {};
      const byStatus: Record<string, number> = {};
      for (const t of tenants) {
        byTier[t.tier] = (byTier[t.tier] ?? 0) + 1;
        byStatus[t.status] = (byStatus[t.status] ?? 0) + 1;
      }
      return ok({
        totalTenants: tenants.length,
        byTier,
        byStatus,
      });
    }},

    // --- Billing / Monetization ---
    { method: 'POST', path: '/api/v2/billing/usage', auth: true, description: 'Record usage', handler: async (ctx) => {
      const { tenantId, userId, resourceId, quantity } = ctx.body as Record<string, string | number>;
      if (!tenantId || !resourceId) return badRequest('tenantId, resourceId required');
      const record = getApiMonetizationPipeline().recordUsage(
        String(tenantId),
        String(resourceId),
        Number(quantity ?? 1),
        { userId: userId ?? '' },
      );
      return created(record);
    }},

    { method: 'GET', path: '/api/v2/billing/usage/:tenantId', auth: true, description: 'Usage summary', handler: async (ctx) => {
      const tenantId = ctx.params.tenantId;
      if (!tenantId) return badRequest('tenantId required');
      return ok(getApiMonetizationPipeline().getUsageSummary(tenantId));
    }},

    { method: 'GET', path: '/api/v2/billing/revenue', auth: true, description: 'Revenue analytics', handler: async () => {
      return ok(getApiMonetizationPipeline().getRevenueAnalytics());
    }},

    { method: 'GET', path: '/api/v2/billing/forecast/:tenantId', auth: true, description: 'Forecast', handler: async (ctx) => {
      const tenantId = ctx.params.tenantId;
      if (!tenantId) return badRequest('tenantId required');
      return ok(getApiMonetizationPipeline().forecast(tenantId));
    }},

    { method: 'GET', path: '/api/v2/billing/dashboard', auth: true, description: 'Revenue dashboard', handler: async () => {
      return ok(getRevenueDashboardEngine().getDashboard());
    }},

    { method: 'GET', path: '/api/v2/billing/cohorts', auth: true, description: 'Cohort analysis', handler: async () => {
      return ok(getRevenueDashboardEngine().getCohorts());
    }},

    { method: 'GET', path: '/api/v2/billing/churn', auth: true, description: 'Churn analysis', handler: async () => {
      return ok(getRevenueDashboardEngine().analyzeChurn());
    }},

    // --- Onboarding ---
    { method: 'POST', path: '/api/v2/onboarding/plans', auth: true, description: 'Create onboarding plan', handler: async (ctx) => {
      const { tenantId, orgName, templateId } = ctx.body as Record<string, string>;
      if (!tenantId || !orgName || !templateId) return badRequest('tenantId, orgName, templateId required');
      return created(getOnboardingEngine().createPlan(tenantId, orgName, templateId));
    }},

    { method: 'GET', path: '/api/v2/onboarding/plans/:id', auth: true, description: 'Get plan', handler: async (ctx) => {
      const id = ctx.params.id;
      if (!id) return badRequest('id required');
      const p = getOnboardingEngine().getPlan(id);
      return p ? ok(p) : notFound('Plan not found');
    }},

    { method: 'POST', path: '/api/v2/onboarding/plans/:id/steps/:stepId/start', auth: true, description: 'Start step', handler: async (ctx) => {
      const id = ctx.params.id;
      const stepId = ctx.params.stepId;
      if (!id || !stepId) return badRequest('id, stepId required');
      getOnboardingEngine().startStep(id, stepId);
      return ok({ success: true });
    }},

    { method: 'POST', path: '/api/v2/onboarding/plans/:id/steps/:stepId/complete', auth: true, description: 'Complete step', handler: async (ctx) => {
      const id = ctx.params.id;
      const stepId = ctx.params.stepId;
      if (!id || !stepId) return badRequest('id, stepId required');
      getOnboardingEngine().completeStep(id, stepId);
      return ok({ success: true });
    }},

    { method: 'GET', path: '/api/v2/onboarding/metrics', auth: true, description: 'Onboarding metrics', handler: async () => {
      return ok(getOnboardingEngine().getMetrics());
    }},

    // --- Admin ---
    { method: 'GET', path: '/api/v2/admin/overview', auth: true, description: 'System overview', handler: async () => {
      return ok(getAdminPanel().getSystemOverview());
    }},

    { method: 'GET', path: '/api/v2/admin/audit', auth: true, description: 'Audit log', handler: async (ctx) => {
      return ok(getAdminPanel().getAuditLog({ limit: Number(ctx.query.limit ?? 50) }));
    }},

    { method: 'GET', path: '/api/v2/admin/incidents', auth: true, description: 'Incidents', handler: async () => {
      return ok(getAdminPanel().getIncidents());
    }},

    { method: 'POST', path: '/api/v2/admin/incidents', auth: true, description: 'Create incident', handler: async (ctx) => {
      const { title, description, severity } = ctx.body as Record<string, string>;
      if (!title) return badRequest('title required');
      const incident: {
        title: string;
        description?: string;
        severity: 'low' | 'medium' | 'high' | 'critical';
        status: 'open';
        affectedServices: string[];
      } = {
        title,
        severity: (severity ?? 'medium') as 'low' | 'medium' | 'high' | 'critical',
        status: 'open',
        affectedServices: [],
      };
      if (description !== undefined) incident.description = description;
      return created(getAdminPanel().createIncident(incident));
    }},

    { method: 'GET', path: '/api/v2/admin/announcements', auth: true, description: 'Announcements', handler: async () => {
      return ok(getAdminPanel().getActiveAnnouncements());
    }},

    // --- Developer Portal ---
    { method: 'POST', path: '/api/v2/developers', auth: false, description: 'Register developer', handler: async (ctx) => {
      const { email, name, company } = ctx.body as Record<string, string>;
      if (!email || !name) return badRequest('email, name required');
      const opts: { company?: string } = {};
      if (company !== undefined) opts.company = company;
      return created(getDeveloperPortal().registerDeveloper(email, name, opts));
    }},

    { method: 'POST', path: '/api/v2/developers/:id/keys', auth: true, description: 'Create API key', handler: async (ctx) => {
      const { name, scopes } = ctx.body as Record<string, string | string[]>;
      const developerId = ctx.params.id;
      if (!developerId) return badRequest('id required');
      const keyName = typeof name === 'string' ? name : Array.isArray(name) ? name[0] : undefined;
      if (!keyName) return badRequest('name required');
      return created(getDeveloperPortal().createApiKey(
        developerId,
        keyName,
        Array.isArray(scopes) ? scopes : ['read'],
      ));
    }},

    { method: 'POST', path: '/api/v2/developers/validate-key', auth: false, description: 'Validate API key', handler: async (ctx) => {
      const { key } = ctx.body as Record<string, string>;
      if (!key) return badRequest('key required');
      return ok(getDeveloperPortal().validateApiKey(key));
    }},

    { method: 'GET', path: '/api/v2/developers/sdks', auth: false, description: 'List SDKs', handler: async () => {
      return ok(getDeveloperPortal().getSdks());
    }},

    { method: 'GET', path: '/api/v2/developers/changelog', auth: false, description: 'Changelog', handler: async () => {
      return ok(getDeveloperPortal().getChangelog());
    }},

    { method: 'GET', path: '/api/v2/developers/analytics', auth: true, description: 'Portal analytics', handler: async () => {
      return ok(getDeveloperPortal().getPortalAnalytics());
    }},

    // --- Growth ---
    { method: 'POST', path: '/api/v2/growth/referral-link', auth: true, description: 'Create referral link', handler: async (ctx) => {
      const { userId, programId } = ctx.body as Record<string, string>;
      if (!userId || !programId) return badRequest('userId, programId required');
      return created(getViralLoopEngine().createReferralLink(userId, programId));
    }},

    { method: 'POST', path: '/api/v2/growth/activity', auth: true, description: 'Record activity', handler: async (ctx) => {
      const { userId } = ctx.body as Record<string, string>;
      if (!userId) return badRequest('userId required');
      return ok(getViralLoopEngine().recordActivity(userId));
    }},

    { method: 'GET', path: '/api/v2/growth/leaderboard', auth: false, description: 'Leaderboard', handler: async () => {
      return ok(getViralLoopEngine().getLeaderboard());
    }},

    { method: 'GET', path: '/api/v2/growth/funnel', auth: true, description: 'Growth funnel', handler: async () => {
      return ok(getViralLoopEngine().getFunnelAnalytics());
    }},

    { method: 'GET', path: '/api/v2/growth/metrics', auth: true, description: 'Growth metrics', handler: async () => {
      return ok(getViralLoopEngine().getGrowthMetrics());
    }},

    // --- Jobs ---
    { method: 'POST', path: '/api/v2/jobs', auth: true, description: 'Submit job', handler: async (ctx) => {
      const { type, payload, priority } = ctx.body as Record<string, unknown>;
      if (!type) return badRequest('type required');
      const req: { type: string; payload: unknown; priority?: 'low' | 'normal' | 'high' } = {
        type: String(type),
        payload,
      };
      if (priority === 'low' || priority === 'normal' || priority === 'high') req.priority = priority;
      return created(getJobProcessor().submit(req));
    }},

    { method: 'GET', path: '/api/v2/jobs/:id', auth: true, description: 'Get job', handler: async (ctx) => {
      const id = ctx.params.id;
      if (!id) return badRequest('id required');
      const j = getJobProcessor().getJob(id);
      return j ? ok(j) : notFound('Job not found');
    }},

    { method: 'GET', path: '/api/v2/jobs/metrics', auth: true, description: 'Job metrics', handler: async () => {
      return ok(getJobProcessor().getMetrics());
    }},

    // --- Rate Limiting ---
    { method: 'GET', path: '/api/v2/rate-limits/metrics', auth: true, description: 'Rate limit metrics', handler: async () => {
      return ok(getRateGovernor().getMetrics());
    }},

    // --- Events ---
    { method: 'GET', path: '/api/v2/events/metrics', auth: true, description: 'Event bus metrics', handler: async () => {
      return ok(getEventBus().getMetrics());
    }},

    // --- Container ---
    { method: 'GET', path: '/api/v2/container/snapshot', auth: true, description: 'Service container snapshot', handler: async () => {
      return ok(getServiceContainer().snapshot());
    }},

    { method: 'GET', path: '/api/v2/container/health', auth: true, description: 'Service health', handler: async () => {
      return ok(await getServiceContainer().healthCheck());
    }},
  ];
}

/**
 * Get route count by category for documentation.
 */
export function getRouteCategories(): Record<string, number> {
  const routes = getPlatformRoutes();
  const categories: Record<string, number> = {};
  for (const route of routes) {
    const cat = route.path.split('/')[3] ?? 'other';
    categories[cat] = (categories[cat] ?? 0) + 1;
  }
  return categories;
}
