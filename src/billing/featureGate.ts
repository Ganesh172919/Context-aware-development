/**
 * Feature Gate Engine
 *
 * Evaluates (user, feature) → allowed/denied.
 *
 * Decision logic:
 *   1. Check feature flag (if flag exists and is disabled → deny)
 *   2. Check subscription tier (feature must be available in user's tier)
 *   3. Check usage quotas (monthly limits for agent runs, API calls, etc.)
 *   4. Return deny reason for upgrade prompts
 *
 * This module is the single source of truth for "can this user do this?".
 */
import { z } from 'zod';
import { BillingError, ErrorCode, type ErrorCodeValue } from '../core/errors/appError.js';
import { createLogger } from '../core/logging/logger.js';
import {
  type SubscriptionTier,
  TIER_DEFAULTS,
  type TierLimits,
} from '../core/config/configSchema.js';

const log = createLogger('feature-gate');

// ---------------------------------------------------------------------------
// Feature definitions
// ---------------------------------------------------------------------------

export const GatedFeature = {
  // Context
  CONTEXT_CREATE: 'context.create',
  CONTEXT_SEMSEARCH: 'context.semsearch',
  CONTEXT_PACKAGE: 'context.package',
  CONTEXT_SUGGEST: 'context.suggest',

  // Agent
  AGENT_RUN: 'agent.run',
  AGENT_CODE_GENERATION: 'agent.codeGeneration',
  AGENT_ADVANCED_PLANNING: 'agent.advancedPlanning',

  // Plugins
  PLUGIN_INSTALL: 'plugin.install',
  PLUGIN_MARKETPLACE: 'plugin.marketplace',
  PLUGIN_PRIVATE: 'plugin.private',

  // Cloud
  CLOUD_SYNC: 'cloud.sync',
  CLOUD_API: 'cloud.api',

  // Team
  TEAM_INVITE: 'team.invite',
  TEAM_SHARED_CONTEXT: 'team.sharedContext',

  // Analytics
  ANALYTICS_ADVANCED: 'analytics.advanced',
  ANALYTICS_EXPORT: 'analytics.export',

  // Admin
  AUDIT_LOG: 'admin.auditLog',
  SSO: 'admin.sso',

  // Bundle
  BUNDLE_EXPORT: 'bundle.export',
  BUNDLE_IMPORT: 'bundle.import',
} as const;

export type GatedFeatureValue = (typeof GatedFeature)[keyof typeof GatedFeature];

// ---------------------------------------------------------------------------
// Feature → minimum tier mapping
// ---------------------------------------------------------------------------

const FEATURE_MIN_TIER: Record<GatedFeatureValue, SubscriptionTier> = {
  // Free tier features
  [GatedFeature.CONTEXT_CREATE]: 'free',
  [GatedFeature.CONTEXT_PACKAGE]: 'free',
  [GatedFeature.CONTEXT_SUGGEST]: 'free',
  [GatedFeature.AGENT_RUN]: 'free',
  [GatedFeature.BUNDLE_EXPORT]: 'free',
  [GatedFeature.BUNDLE_IMPORT]: 'free',

  // Pro tier features
  [GatedFeature.AGENT_CODE_GENERATION]: 'pro',
  [GatedFeature.CONTEXT_SEMSEARCH]: 'pro',
  [GatedFeature.PLUGIN_INSTALL]: 'pro',
  [GatedFeature.PLUGIN_MARKETPLACE]: 'pro',
  [GatedFeature.CLOUD_SYNC]: 'pro',
  [GatedFeature.CLOUD_API]: 'pro',
  [GatedFeature.ANALYTICS_ADVANCED]: 'pro',
  [GatedFeature.ANALYTICS_EXPORT]: 'pro',
  [GatedFeature.AGENT_ADVANCED_PLANNING]: 'pro',

  // Team tier features
  [GatedFeature.TEAM_INVITE]: 'team',
  [GatedFeature.TEAM_SHARED_CONTEXT]: 'team',
  [GatedFeature.AUDIT_LOG]: 'team',
  [GatedFeature.PLUGIN_PRIVATE]: 'team',

  // Enterprise tier features
  [GatedFeature.SSO]: 'enterprise',
};

// ---------------------------------------------------------------------------
// Gate result
// ---------------------------------------------------------------------------

export enum GateDecision {
  ALLOWED = 'ALLOWED',
  TIER_UPGRADE_REQUIRED = 'TIER_UPGRADE_REQUIRED',
  QUOTA_EXCEEDED = 'QUOTA_EXCEEDED',
  FEATURE_DISABLED = 'FEATURE_DISABLED',
}

export interface GateResult {
  decision: GateDecision;
  feature: GatedFeatureValue;
  currentTier: SubscriptionTier;
  requiredTier?: SubscriptionTier;
  quotaInfo?: {
    used: number;
    limit: number;
    resource: string;
  };
  message?: string;
}

// ---------------------------------------------------------------------------
// User context for gate evaluation
// ---------------------------------------------------------------------------

export interface GateUserContext {
  userId: string;
  tier: SubscriptionTier;
  usage: {
    contextUnitsCount: number;
    agentRunsThisMonth: number;
    apiRequestsThisMonth: number;
    pluginsInstalled: number;
    teamMembersCount: number;
    storageMb: number;
  };
  /** Custom limits (e.g., enterprise overrides). */
  customLimits?: Partial<TierLimits>;
}

// ---------------------------------------------------------------------------
// Tier hierarchy
// ---------------------------------------------------------------------------

const TIER_HIERARCHY: SubscriptionTier[] = ['free', 'pro', 'team', 'enterprise'];

function tierIndex(tier: SubscriptionTier): number {
  return TIER_HIERARCHY.indexOf(tier);
}

function isTierAtLeast(userTier: SubscriptionTier, requiredTier: SubscriptionTier): boolean {
  return tierIndex(userTier) >= tierIndex(requiredTier);
}

// ---------------------------------------------------------------------------
// Gate evaluation
// ---------------------------------------------------------------------------

/**
 * Evaluate whether a user can access a gated feature.
 */
export function evaluateGate(
  feature: GatedFeatureValue,
  user: GateUserContext,
): GateResult {
  const requiredTier = FEATURE_MIN_TIER[feature];

  // 1. Check tier access
  if (requiredTier && !isTierAtLeast(user.tier, requiredTier)) {
    return {
      decision: GateDecision.TIER_UPGRADE_REQUIRED,
      feature,
      currentTier: user.tier,
      requiredTier,
      message: `This feature requires the ${requiredTier} plan or higher. You are currently on the ${user.tier} plan.`,
    };
  }

  // 2. Check quotas
  const limits = { ...TIER_DEFAULTS[user.tier], ...user.customLimits };
  const quotaResult = checkQuotas(feature, user.usage, limits);
  if (quotaResult) {
    return {
      decision: GateDecision.QUOTA_EXCEEDED,
      feature,
      currentTier: user.tier,
      quotaInfo: quotaResult,
      message: `You've reached your ${quotaResult.resource} limit (${quotaResult.used}/${quotaResult.limit}). Upgrade your plan for higher limits.`,
    };
  }

  return {
    decision: GateDecision.ALLOWED,
    feature,
    currentTier: user.tier,
  };
}

/**
 * Evaluate and throw if denied.
 */
export function requireFeatureAccess(
  feature: GatedFeatureValue,
  user: GateUserContext,
): void {
  const result = evaluateGate(feature, user);

  if (result.decision === GateDecision.TIER_UPGRADE_REQUIRED) {
    const options: {
      code: typeof ErrorCode.TIER_UPGRADE_REQUIRED;
      requiredTier?: string;
      details: Record<string, unknown>;
    } = {
      code: ErrorCode.TIER_UPGRADE_REQUIRED,
      details: {
        feature,
        currentTier: result.currentTier,
        requiredTier: result.requiredTier,
      },
    };
    if (result.requiredTier) options.requiredTier = result.requiredTier;
    throw new BillingError(result.message ?? 'Upgrade required', options);
  }

  if (result.decision === GateDecision.QUOTA_EXCEEDED) {
    throw new BillingError(result.message ?? 'Quota exceeded', {
      code: ErrorCode.USAGE_LIMIT_REACHED,
      details: {
        feature,
        currentTier: result.currentTier,
        quotaInfo: result.quotaInfo,
      },
    });
  }

  if (result.decision === GateDecision.FEATURE_DISABLED) {
    throw new BillingError(result.message ?? 'Feature not available', {
      code: ErrorCode.FEATURE_NOT_AVAILABLE,
      details: { feature },
    });
  }
}

// ---------------------------------------------------------------------------
// Quota checks
// ---------------------------------------------------------------------------

function checkQuotas(
  feature: GatedFeatureValue,
  usage: GateUserContext['usage'],
  limits: TierLimits,
): { used: number; limit: number; resource: string } | null {
  // Map features to the quota they consume
  switch (feature) {
    case GatedFeature.CONTEXT_CREATE:
      if (limits.maxContextUnits >= 0 && usage.contextUnitsCount >= limits.maxContextUnits) {
        return {
          used: usage.contextUnitsCount,
          limit: limits.maxContextUnits,
          resource: 'context units',
        };
      }
      break;

    case GatedFeature.AGENT_RUN:
    case GatedFeature.AGENT_CODE_GENERATION:
    case GatedFeature.AGENT_ADVANCED_PLANNING:
      if (limits.maxAgentRunsPerMonth >= 0 && usage.agentRunsThisMonth >= limits.maxAgentRunsPerMonth) {
        return {
          used: usage.agentRunsThisMonth,
          limit: limits.maxAgentRunsPerMonth,
          resource: 'agent runs this month',
        };
      }
      break;

    case GatedFeature.CLOUD_API:
      if (limits.maxApiRequestsPerMonth >= 0 && usage.apiRequestsThisMonth >= limits.maxApiRequestsPerMonth) {
        return {
          used: usage.apiRequestsThisMonth,
          limit: limits.maxApiRequestsPerMonth,
          resource: 'API requests this month',
        };
      }
      break;

    case GatedFeature.PLUGIN_INSTALL:
    case GatedFeature.PLUGIN_MARKETPLACE:
      if (limits.maxPlugins >= 0 && usage.pluginsInstalled >= limits.maxPlugins) {
        return {
          used: usage.pluginsInstalled,
          limit: limits.maxPlugins,
          resource: 'installed plugins',
        };
      }
      break;

    case GatedFeature.TEAM_INVITE:
      if (limits.maxTeamMembers >= 0 && usage.teamMembersCount >= limits.maxTeamMembers) {
        return {
          used: usage.teamMembersCount,
          limit: limits.maxTeamMembers,
          resource: 'team members',
        };
      }
      break;
  }

  return null;
}

/**
 * Get upgrade information for display to users.
 */
export function getUpgradeInfo(
  currentTier: SubscriptionTier,
): { nextTier: SubscriptionTier; features: string[] } | null {
  const idx = tierIndex(currentTier);
  if (idx >= TIER_HIERARCHY.length - 1) return null;

  const nextTier = TIER_HIERARCHY[idx + 1]!;
  const newFeatures: string[] = [];

  for (const [feature, minTier] of Object.entries(FEATURE_MIN_TIER)) {
    if (tierIndex(minTier) === idx + 1) {
      newFeatures.push(feature);
    }
  }

  return { nextTier, features: newFeatures };
}
