import { createLogger } from '../core/logging/logger.js';
import { TIER_DEFAULTS, type SubscriptionTier, type TierLimits } from '../core/config/configSchema.js';
import { getSubscriptionManager } from './subscriptionManager.js';

const log = createLogger('license-entitlements');

export interface LicenseEntitlements {
  userId: string;
  tier: SubscriptionTier;
  limits: TierLimits;
  features: Record<string, boolean>;
  computedAt: string;
}

const TIER_FEATURES: Record<SubscriptionTier, string[]> = {
  free: ['runner_first', 'byok_llm', 'basic_dashboard'],
  pro: ['runner_first', 'byok_llm', 'workflows', 'marketplace', 'api_keys'],
  team: ['runner_first', 'byok_llm', 'workflows', 'marketplace', 'rbac', 'private_plugins', 'audit_export'],
  enterprise: ['runner_first', 'byok_llm', 'workflows', 'marketplace', 'rbac', 'private_plugins', 'audit_export', 'sso', 'scim'],
};

function featuresForTier(tier: SubscriptionTier): Record<string, boolean> {
  const all = new Set<string>();
  for (const arr of Object.values(TIER_FEATURES)) for (const f of arr) all.add(f);

  const enabled = new Set<string>(TIER_FEATURES[tier] ?? []);
  const out: Record<string, boolean> = {};
  for (const f of all) out[f] = enabled.has(f);
  return out;
}

export class LicenseEntitlementEngine {
  resolve(userId: string): LicenseEntitlements {
    const tier = getSubscriptionManager().getEffectiveTier(userId);
    const limits = TIER_DEFAULTS[tier];
    const entitlements: LicenseEntitlements = {
      userId,
      tier,
      limits,
      features: featuresForTier(tier),
      computedAt: new Date().toISOString(),
    };
    return entitlements;
  }

  isFeatureEnabled(userId: string, featureKey: string): boolean {
    const ent = this.resolve(userId);
    return ent.features[featureKey] ?? false;
  }
}

let _engine: LicenseEntitlementEngine | null = null;

export function getLicenseEntitlementEngine(): LicenseEntitlementEngine {
  if (!_engine) {
    _engine = new LicenseEntitlementEngine();
    log.debug('license_entitlements.init');
  }
  return _engine;
}

export function resetLicenseEntitlementEngine(): void {
  _engine = null;
}

