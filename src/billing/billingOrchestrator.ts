import { createLogger } from '../core/logging/logger.js';
import { TIER_DEFAULTS, type SubscriptionTier } from '../core/config/configSchema.js';
import { getApiKeyManager } from '../auth/apiKeyManager.js';
import { getUsageMeter } from './usageMeter.js';
import { getTokenTracker, type TokenBudget } from './tokenTracker.js';
import { evaluateGate, GateDecision, GatedFeature, type GatedFeatureValue } from './featureGate.js';
import {
  getSubscriptionManager,
  type SubscriptionRecord,
  TIER_PRICING,
} from './subscriptionManager.js';

const log = createLogger('billing-orchestrator');

export interface QuotaStatus {
  resource: string;
  used: number;
  limit: number;
  percentUsed: number;
}

export interface TokenStatus {
  totalTokens: number;
  totalCostCents: number;
  budgetPercent: number;
  withinBudget: boolean;
}

export interface UsageReport {
  userId: string;
  tier: SubscriptionTier;
  period: string;
  usage: Record<string, number>;
  tokens: TokenStatus;
  quotaStatus: QuotaStatus[];
}

export interface RevenueSnapshot {
  period: string;
  totalRevenueCents: number;
  mrrCents: number;
  avgRevenuePerUserCents: number;
  churnRate: number;
  subscribersByTier: Record<SubscriptionTier, number>;
}

export interface SignupResult {
  subscription: SubscriptionRecord;
  apiKeyHint: string;
  welcomeFeatures: string[];
  tokenBudget: TokenBudget;
}

export interface UpgradeResult {
  previousTier: SubscriptionTier;
  newTier: SubscriptionTier;
  prorationCreditCents: number;
  prorationChargeCents: number;
  netChargeCents: number;
  unlockedFeatures: string[];
  subscription: SubscriptionRecord;
}

function currentPeriod(d: Date = new Date()): string {
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${yyyy}-${mm}`;
}

function percentUsed(used: number, limit: number): number {
  if (limit < 0) return 0;
  if (limit === 0) return used > 0 ? 100 : 0;
  return Math.min(100, Math.round((used / limit) * 10_000) / 100);
}

function featuresForTier(tier: SubscriptionTier): string[] {
  if (tier === 'free') {
    return ['100 context units', 'Runner-first local execution', 'Basic context packaging', 'Community plugins'];
  }
  if (tier === 'pro') return ['Workflows (cron/webhook)', 'Marketplace access', 'Advanced analytics'];
  if (tier === 'team') return ['Team RBAC', 'Private plugins', 'Audit log retention'];
  return ['SSO/SCIM', 'Custom entitlements', 'Dedicated support'];
}

function tokenBudgetForTier(tier: SubscriptionTier): TokenBudget {
  switch (tier) {
    case 'free':
      return { maxTokensPerMonth: 50_000, maxCostCentsPerMonth: 0, warnAtPercent: 90 };
    case 'pro':
      return { maxTokensPerMonth: 2_000_000, maxCostCentsPerMonth: 0, warnAtPercent: 90 };
    case 'team':
      return { maxTokensPerMonth: 5_000_000, maxCostCentsPerMonth: 0, warnAtPercent: 90 };
    case 'enterprise':
      return { maxTokensPerMonth: 50_000_000, maxCostCentsPerMonth: 0, warnAtPercent: 90 };
  }
}

function isGatedFeatureValue(feature: string): feature is GatedFeatureValue {
  return (Object.values(GatedFeature) as string[]).includes(feature);
}

export class BillingOrchestrator {
  checkFeatureAccess(
    userId: string,
    feature: string,
  ): { decision: GateDecision; requiredTier?: SubscriptionTier } {
    if (!isGatedFeatureValue(feature)) {
      log.warn('gate.unknown_feature', { userId, feature });
      return { decision: GateDecision.ALLOWED };
    }

    const subs = getSubscriptionManager();
    const tier = subs.getEffectiveTier(userId);

    const bucket = currentPeriod();
    const meter = getUsageMeter();
    const apiUsage = meter.getApiRequestUsage(userId, bucket);
    const agentUsage = meter.getAgentRunUsage(userId, bucket);

    const result = evaluateGate(feature, {
      userId,
      tier,
      usage: {
        contextUnitsCount: 0,
        agentRunsThisMonth: agentUsage.totalRuns,
        apiRequestsThisMonth: apiUsage.totalRequests,
        pluginsInstalled: 0,
        teamMembersCount: 1,
        storageMb: 0,
      },
    });

    if (result.requiredTier) {
      return { decision: result.decision, requiredTier: result.requiredTier };
    }
    return { decision: result.decision };
  }

  getUsageReport(userId: string, period?: string): UsageReport {
    const bucket = period ?? currentPeriod();
    const subs = getSubscriptionManager();
    const tier = subs.getEffectiveTier(userId);
    const limits = TIER_DEFAULTS[tier];

    const meter = getUsageMeter();
    const api = meter.getApiRequestUsage(userId, bucket);
    const agent = meter.getAgentRunUsage(userId, bucket);

    const tokenTracker = getTokenTracker();
    const tokenSummary = tokenTracker.getMonthSummary(userId);
    const budget = tokenTracker.checkBudget(userId);

    const usage: Record<string, number> = {
      api_request: api.totalRequests,
      agent_run: agent.totalRuns,
      apiRequestsThisMonth: api.totalRequests,
      agentRunsThisMonth: agent.totalRuns,
      tokenEventsThisMonth: tokenSummary.eventCount,
      tokensThisMonth: tokenSummary.totalTokens,
    };

    const quotaStatus: QuotaStatus[] = [
      {
        resource: 'api_requests',
        used: api.totalRequests,
        limit: limits.maxApiRequestsPerMonth,
        percentUsed: percentUsed(api.totalRequests, limits.maxApiRequestsPerMonth),
      },
      {
        resource: 'agent_runs',
        used: agent.totalRuns,
        limit: limits.maxAgentRunsPerMonth,
        percentUsed: percentUsed(agent.totalRuns, limits.maxAgentRunsPerMonth),
      },
      {
        resource: 'context_units',
        used: 0,
        limit: limits.maxContextUnits,
        percentUsed: 0,
      },
      {
        resource: 'plugins',
        used: 0,
        limit: limits.maxPlugins,
        percentUsed: 0,
      },
      {
        resource: 'team_members',
        used: 1,
        limit: limits.maxTeamMembers,
        percentUsed: percentUsed(1, limits.maxTeamMembers),
      },
      {
        resource: 'storage_mb',
        used: 0,
        limit: Math.round(limits.maxStorageMb),
        percentUsed: 0,
      },
    ];

    return {
      userId,
      tier,
      period: bucket,
      usage,
      tokens: {
        totalTokens: tokenSummary.totalTokens,
        totalCostCents: tokenSummary.totalCostCents,
        budgetPercent: Math.round(budget.usagePercent * 10) / 10,
        withinBudget: budget.withinBudget,
      },
      quotaStatus,
    };
  }

  getRevenueSnapshot(period?: string): RevenueSnapshot {
    const bucket = period ?? currentPeriod();
    const subs = getSubscriptionManager().listSubscriptions();

    const subscribersByTier: Record<SubscriptionTier, number> = {
      free: 0,
      pro: 0,
      team: 0,
      enterprise: 0,
    };

    let mrrCents = 0;
    let active = 0;
    let churned = 0;

    for (const s of subs) {
      if (s.status === 'canceled' || s.status === 'expired') {
        churned += 1;
        continue;
      }
      active += 1;
      subscribersByTier[s.tier] += 1;
      mrrCents += TIER_PRICING[s.tier].monthlyPriceCents;
    }

    const total = subs.length;
    const churnRate = total > 0 ? churned / total : 0;
    const avgRevenuePerUserCents = active > 0 ? Math.round((mrrCents / active) * 100) / 100 : 0;

    return {
      period: bucket,
      totalRevenueCents: mrrCents,
      mrrCents,
      avgRevenuePerUserCents,
      churnRate,
      subscribersByTier,
    };
  }

  async signup(userId: string, options?: { tier?: SubscriptionTier; trialDays?: number }): Promise<SignupResult> {
    const tier: SubscriptionTier = options?.tier ?? 'free';
    const trialDays = typeof options?.trialDays === 'number'
      ? Math.max(0, Math.floor(options.trialDays))
      : (tier === 'free' ? 0 : 14);
    const subs = getSubscriptionManager();
    const subscription = await subs.createSubscription({
      userId,
      tier,
      trialDays,
    });

    const keyMgr = getApiKeyManager();
    const { plainKey, record } = keyMgr.createKey({
      userId,
      name: 'default',
      scope: 'write',
    });

    const apiKeyHint = `${record.prefix}...${plainKey.slice(-6)}`;
    const welcomeFeatures = featuresForTier(subscription.tier);

    const tokenTracker = getTokenTracker();
    const tokenBudget = tokenBudgetForTier(subscription.tier);
    tokenTracker.setBudget(userId, tokenBudget);

    log.info('signup.completed', { userId, tier: subscription.tier, keyId: record.id });
    return { subscription, apiKeyHint, welcomeFeatures, tokenBudget };
  }

  async upgrade(userId: string, newTier: SubscriptionTier): Promise<UpgradeResult> {
    const subs = getSubscriptionManager();
    const current = subs.getActiveSubscription(userId);
    const previousTier = current.tier;

    const tierRank: Record<SubscriptionTier, number> = { free: 0, pro: 1, team: 2, enterprise: 3 };
    if ((tierRank[newTier] ?? 0) < (tierRank[previousTier] ?? 0)) {
      throw new Error(`Cannot upgrade from ${previousTier} to ${newTier}: use downgrade instead`);
    }
    const proration = subs.calculateProration(current, newTier);

    const upgraded = await subs.upgradeTier(userId, newTier);
    const unlockedFeatures = featuresForTier(newTier).filter((f) => !featuresForTier(previousTier).includes(f));

    const tokenTracker = getTokenTracker();
    tokenTracker.setBudget(userId, tokenBudgetForTier(upgraded.tier));

    return {
      previousTier,
      newTier,
      prorationCreditCents: proration.creditCents,
      prorationChargeCents: proration.chargeCents,
      netChargeCents: proration.netCents,
      unlockedFeatures,
      subscription: upgraded,
    };
  }

  async downgrade(userId: string, newTier: SubscriptionTier): Promise<SubscriptionRecord> {
    const subs = getSubscriptionManager();
    const downgraded = await subs.downgradeTier(userId, newTier);

    const tokenTracker = getTokenTracker();
    tokenTracker.setBudget(userId, tokenBudgetForTier(downgraded.tier));

    return downgraded;
  }
}

let _orchestrator: BillingOrchestrator | null = null;

export function getBillingOrchestrator(): BillingOrchestrator {
  if (!_orchestrator) _orchestrator = new BillingOrchestrator();
  return _orchestrator;
}

export function resetBillingOrchestrator(): void {
  _orchestrator = null;
}
