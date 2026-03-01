/**
 * Platform Bootstrap — Initializes all SaaS platform services.
 *
 * Wires up the service container, event bus, configuration vault,
 * tenant isolation, rate governor, billing, admin panel, and all
 * other platform modules into a cohesive startup sequence.
 */

import { getServiceContainer } from '../core/container/serviceContainer.js';
import { getEventBus } from '../core/events/eventBus.js';
import { getConfigVault } from '../core/config/configVault.js';
import { getTenantIsolationEngine } from '../core/tenant/tenantIsolation.js';
import { getRateGovernor } from '../core/rateLimit/rateGovernor.js';
import { getApiMonetizationPipeline } from '../billing/apiMonetization.js';
import { getRevenueDashboardEngine } from '../billing/revenueDashboard.js';
import { getOnboardingEngine } from '../billing/enterpriseOnboarding.js';
import { getAdminPanel } from '../admin/controlPanel.js';
import { getDeveloperPortal } from '../api/portal/developerPortal.js';
import { getViralLoopEngine } from '../analytics/viralLoopEngine.js';
import { getJobProcessor } from '../queue/jobProcessor.js';
import { getIntelligenceAmplifier } from '../agent/intelligence/amplifier.js';

export interface BootstrapResult {
  success: boolean;
  servicesInitialized: number;
  errors: string[];
  durationMs: number;
}

export async function bootstrapPlatform(): Promise<BootstrapResult> {
  const start = Date.now();
  const errors: string[] = [];
  let servicesInitialized = 0;

  const container = getServiceContainer();
  const bus = getEventBus();
  const config = getConfigVault();

  try {
    // 1. Load configuration
    config.loadFromEnv('CAD_');
    servicesInitialized++;

    // 2. Register core services in container
    container.registerValue('config', config);
    container.registerValue('eventBus', bus);
    container.registerValue('tenantEngine', getTenantIsolationEngine());
    container.registerValue('rateGovernor', getRateGovernor());
    servicesInitialized += 4;

    // 3. Configure rate limiting rules
    const governor = getRateGovernor();
    governor.addRule({
      id: 'api-global', name: 'Global API Rate Limit',
      algorithm: 'sliding_window', maxRequests: 1000,
      windowMs: 60_000, burstAllowance: 100,
      penaltyMultiplier: 2, applyTo: 'global',
    });
    governor.addRule({
      id: 'api-tenant-free', name: 'Free Tier Rate Limit',
      algorithm: 'token_bucket', maxRequests: 100,
      windowMs: 60_000, burstAllowance: 20,
      penaltyMultiplier: 3, applyTo: 'tenant', tier: 'free',
    });
    governor.addRule({
      id: 'api-tenant-pro', name: 'Pro Tier Rate Limit',
      algorithm: 'token_bucket', maxRequests: 5000,
      windowMs: 60_000, burstAllowance: 500,
      penaltyMultiplier: 2, applyTo: 'tenant', tier: 'pro',
    });
    governor.addRule({
      id: 'agent-execution', name: 'Agent Execution Limit',
      algorithm: 'fixed_window', maxRequests: 10,
      windowMs: 3600_000, burstAllowance: 2,
      penaltyMultiplier: 5, applyTo: 'tenant',
      endpoints: ['/api/v2/agent/execute'],
    });

    // 4. Configure monetizable resources
    const monetization = getApiMonetizationPipeline();
    monetization.defineResource({
      id: 'api_calls', name: 'API Calls', unit: 'call',
      pricingModel: 'tiered', basePriceCents: 0,
      tiers: [
        { from: 0, to: 1000, unitPriceCents: 0, flatFeeCents: 0 },
        { from: 1001, to: 10000, unitPriceCents: 0.1, flatFeeCents: 0 },
        { from: 10001, to: 100000, unitPriceCents: 0.05, flatFeeCents: 0 },
        { from: 100001, to: Infinity, unitPriceCents: 0.02, flatFeeCents: 0 },
      ],
      includedInPlan: 1000, overageEnabled: true, overagePriceCents: 0.1,
    });
    monetization.defineResource({
      id: 'agent_tokens', name: 'AI Agent Tokens', unit: 'token',
      pricingModel: 'per_unit', basePriceCents: 0.001,
      tiers: [], includedInPlan: 100_000,
      overageEnabled: true, overagePriceCents: 0.002,
    });
    monetization.defineResource({
      id: 'storage_mb', name: 'Storage', unit: 'MB',
      pricingModel: 'graduated', basePriceCents: 0,
      tiers: [
        { from: 0, to: 500, unitPriceCents: 0, flatFeeCents: 0 },
        { from: 501, to: 5000, unitPriceCents: 0.5, flatFeeCents: 0 },
        { from: 5001, to: 50000, unitPriceCents: 0.3, flatFeeCents: 0 },
      ],
      includedInPlan: 500, overageEnabled: true, overagePriceCents: 0.5,
    });
    container.registerValue('monetization', monetization);
    servicesInitialized++;

    // 5. Register remaining services
    container.registerValue('revenueDashboard', getRevenueDashboardEngine());
    container.registerValue('onboarding', getOnboardingEngine());
    container.registerValue('adminPanel', getAdminPanel());
    container.registerValue('developerPortal', getDeveloperPortal());
    container.registerValue('viralEngine', getViralLoopEngine());
    container.registerValue('jobProcessor', getJobProcessor());
    container.registerValue('intelligence', getIntelligenceAmplifier());
    servicesInitialized += 7;

    // 6. Configure default referral program
    getViralLoopEngine().createProgram({
      id: 'default', name: 'ContextOS Referral Program',
      active: true, rewardType: 'credits',
      referrerReward: 500, refereeReward: 200,
      maxRewardsPerUser: 20,
    });

    // 7. Register background job handlers
    const jobProcessor = getJobProcessor();
    jobProcessor.registerHandler('usage_aggregation', async (job) => {
      const payload = job.payload as Record<string, string>;
      const tenantId = payload['tenantId'];
      if (!tenantId) throw new Error('usage_aggregation missing tenantId');
      const period = payload['period'];
      return getApiMonetizationPipeline().getUsageSummary(tenantId, period);
    });
    jobProcessor.registerHandler('revenue_snapshot', async () => {
      return getRevenueDashboardEngine().takeSnapshot();
    });
    jobProcessor.registerHandler('memory_consolidation', async () => {
      const { getPersistentMemory } = await import('../agent/memory/persistentMemory.js');
      return getPersistentMemory().consolidate();
    });
    jobProcessor.registerHandler('rate_limit_cleanup', async () => {
      return getRateGovernor().cleanup();
    });

    // 8. Emit platform ready event
    bus.fire('platform.ready', {
      servicesInitialized,
      environment: config.getEnvironment(),
      timestamp: new Date().toISOString(),
    });

  } catch (err) {
    errors.push((err as Error).message);
  }

  return {
    success: errors.length === 0,
    servicesInitialized,
    errors,
    durationMs: Date.now() - start,
  };
}

export async function shutdownPlatform(): Promise<void> {
  const container = getServiceContainer();
  const bus = getEventBus();
  const jobProcessor = getJobProcessor();

  bus.fire('platform.shutting_down', { timestamp: new Date().toISOString() });
  jobProcessor.stop();
  await container.shutdown();
}
