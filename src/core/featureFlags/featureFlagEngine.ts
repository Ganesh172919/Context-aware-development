/**
 * Advanced Feature Flag System — Enterprise feature gating with targeting.
 *
 * Provides granular feature control with:
 *   - User/tenant/tier-based targeting
 *   - Percentage-based rollout
 *   - Kill switches for emergency disabling
 *   - Flag dependencies (feature X requires Y enabled)
 *   - Analytics on flag usage
 *   - Scheduled activation/deactivation
 *   - Override management
 *   - Real-time flag evaluation
 */

import { randomUUID } from 'node:crypto';
import { createLogger } from '../logging/logger.js';

const log = createLogger('feature-flags-v2');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type FlagStatus = 'enabled' | 'disabled' | 'gradual_rollout' | 'scheduled';

export interface FeatureFlag {
  id: string;
  key: string;
  name: string;
  description: string;
  status: FlagStatus;
  /** Rollout percentage (0-100) for gradual rollout. */
  rolloutPercentage: number;
  /** Tiers that have access. Empty = all tiers. */
  allowedTiers: string[];
  /** Specific user IDs that have access regardless of other rules. */
  allowedUsers: string[];
  /** Specific tenant IDs that have access. */
  allowedTenants: string[];
  /** Feature keys that must be enabled before this flag. */
  dependencies: string[];
  /** Flag-level overrides (userId → boolean). */
  overrides: Map<string, boolean>;
  /** Optional: scheduled activation time. */
  scheduleStart?: string;
  /** Optional: scheduled deactivation time. */
  scheduleEnd?: string;
  /** Kill switch — immediately disables regardless of other rules. */
  killed: boolean;
  /** Custom metadata. */
  metadata: Record<string, string>;
  /** Tag categorization. */
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface FlagEvaluationContext {
  userId?: string;
  tenantId?: string;
  tier?: string;
  environment?: string;
  attributes?: Record<string, string>;
}

export interface FlagEvaluationResult {
  key: string;
  enabled: boolean;
  reason: string;
  source: 'kill_switch' | 'schedule' | 'override' | 'allowlist' | 'tier' | 'rollout' | 'default' | 'dependency';
  evaluatedAt: string;
}

export interface FlagUsageStats {
  key: string;
  totalEvaluations: number;
  enabledCount: number;
  disabledCount: number;
  enabledPercentage: number;
  lastEvaluated: string;
  uniqueUsers: Set<string>;
}

// ---------------------------------------------------------------------------
// Feature Flag Engine
// ---------------------------------------------------------------------------

export class FeatureFlagEngine {
  private readonly flags = new Map<string, FeatureFlag>();
  private readonly usageStats = new Map<string, FlagUsageStats>();
  private readonly evaluationLog: Array<{ key: string; userId?: string; enabled: boolean; timestamp: string }> = [];

  // -----------------------------------------------------------------------
  // Flag CRUD
  // -----------------------------------------------------------------------

  createFlag(options: {
    key: string;
    name: string;
    description: string;
    status?: FlagStatus;
    rolloutPercentage?: number;
    allowedTiers?: string[];
    allowedUsers?: string[];
    allowedTenants?: string[];
    dependencies?: string[];
    tags?: string[];
    metadata?: Record<string, string>;
    scheduleStart?: string;
    scheduleEnd?: string;
  }): FeatureFlag {
    if (this.flags.has(options.key)) {
      throw new Error(`Feature flag '${options.key}' already exists`);
    }

    const flag: FeatureFlag = {
      id: randomUUID(),
      key: options.key,
      name: options.name,
      description: options.description,
      status: options.status ?? 'disabled',
      rolloutPercentage: options.rolloutPercentage ?? 0,
      allowedTiers: options.allowedTiers ?? [],
      allowedUsers: options.allowedUsers ?? [],
      allowedTenants: options.allowedTenants ?? [],
      dependencies: options.dependencies ?? [],
      overrides: new Map(),
      killed: false,
      metadata: options.metadata ?? {},
      tags: options.tags ?? [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    if (options.scheduleStart !== undefined) flag.scheduleStart = options.scheduleStart;
    if (options.scheduleEnd !== undefined) flag.scheduleEnd = options.scheduleEnd;

    this.flags.set(options.key, flag);
    this.usageStats.set(options.key, {
      key: options.key,
      totalEvaluations: 0,
      enabledCount: 0,
      disabledCount: 0,
      enabledPercentage: 0,
      lastEvaluated: '',
      uniqueUsers: new Set(),
    });

    log.info('Feature flag created', { key: options.key, name: options.name, status: flag.status });
    return flag;
  }

  updateFlag(key: string, updates: Partial<Pick<FeatureFlag, 'status' | 'rolloutPercentage' | 'allowedTiers' | 'allowedUsers' | 'allowedTenants' | 'dependencies' | 'scheduleStart' | 'scheduleEnd' | 'metadata' | 'tags'>>): FeatureFlag {
    const flag = this.getFlagOrThrow(key);
    Object.assign(flag, updates, { updatedAt: new Date().toISOString() });
    log.info('Feature flag updated', { key, updates: Object.keys(updates) });
    return flag;
  }

  deleteFlag(key: string): void {
    this.flags.delete(key);
    this.usageStats.delete(key);
    log.info('Feature flag deleted', { key });
  }

  getFlag(key: string): FeatureFlag | undefined {
    return this.flags.get(key);
  }

  listFlags(filter?: { status?: FlagStatus; tag?: string }): FeatureFlag[] {
    let results = [...this.flags.values()];
    if (filter?.status) results = results.filter((f) => f.status === filter.status);
    if (filter?.tag) results = results.filter((f) => f.tags.includes(filter.tag!));
    return results;
  }

  // -----------------------------------------------------------------------
  // Kill switch
  // -----------------------------------------------------------------------

  killFlag(key: string): void {
    const flag = this.getFlagOrThrow(key);
    flag.killed = true;
    flag.updatedAt = new Date().toISOString();
    log.warn('Feature flag KILLED', { key });
  }

  reviveFlag(key: string): void {
    const flag = this.getFlagOrThrow(key);
    flag.killed = false;
    flag.updatedAt = new Date().toISOString();
    log.info('Feature flag revived', { key });
  }

  // -----------------------------------------------------------------------
  // Overrides
  // -----------------------------------------------------------------------

  setOverride(key: string, userId: string, enabled: boolean): void {
    const flag = this.getFlagOrThrow(key);
    flag.overrides.set(userId, enabled);
    flag.updatedAt = new Date().toISOString();
  }

  removeOverride(key: string, userId: string): void {
    const flag = this.flags.get(key);
    if (flag) {
      flag.overrides.delete(userId);
      flag.updatedAt = new Date().toISOString();
    }
  }

  // -----------------------------------------------------------------------
  // Evaluation
  // -----------------------------------------------------------------------

  isEnabled(key: string, context?: FlagEvaluationContext): boolean {
    return this.evaluate(key, context).enabled;
  }

  evaluate(key: string, context?: FlagEvaluationContext): FlagEvaluationResult {
    const flag = this.flags.get(key);
    const now = new Date().toISOString();

    if (!flag) {
      return { key, enabled: false, reason: 'Flag not found', source: 'default', evaluatedAt: now };
    }

    // Track usage
    this.recordEvaluation(key, context?.userId, false); // will update after eval

    // 1. Kill switch — highest priority
    if (flag.killed) {
      this.recordEvaluation(key, context?.userId, false);
      return { key, enabled: false, reason: 'Kill switch active', source: 'kill_switch', evaluatedAt: now };
    }

    // 2. Schedule check
    if (flag.status === 'scheduled') {
      const nowDate = new Date();
      if (flag.scheduleStart && nowDate < new Date(flag.scheduleStart)) {
        return { key, enabled: false, reason: 'Scheduled start not reached', source: 'schedule', evaluatedAt: now };
      }
      if (flag.scheduleEnd && nowDate > new Date(flag.scheduleEnd)) {
        return { key, enabled: false, reason: 'Scheduled end passed', source: 'schedule', evaluatedAt: now };
      }
    }

    // 3. Override check
    if (context?.userId && flag.overrides.has(context.userId)) {
      const overrideValue = flag.overrides.get(context.userId)!;
      this.recordEvaluation(key, context.userId, overrideValue);
      return { key, enabled: overrideValue, reason: 'User override', source: 'override', evaluatedAt: now };
    }

    // 4. Disabled flag
    if (flag.status === 'disabled') {
      return { key, enabled: false, reason: 'Flag disabled', source: 'default', evaluatedAt: now };
    }

    // 5. Dependencies check
    for (const dep of flag.dependencies) {
      if (!this.isEnabled(dep, context)) {
        return { key, enabled: false, reason: `Dependency '${dep}' not met`, source: 'dependency', evaluatedAt: now };
      }
    }

    // 6. Allowlist (users)
    if (flag.allowedUsers.length > 0 && context?.userId) {
      if (flag.allowedUsers.includes(context.userId)) {
        this.recordEvaluation(key, context.userId, true);
        return { key, enabled: true, reason: 'User in allowlist', source: 'allowlist', evaluatedAt: now };
      }
    }

    // 7. Allowlist (tenants)
    if (flag.allowedTenants.length > 0 && context?.tenantId) {
      if (flag.allowedTenants.includes(context.tenantId)) {
        this.recordEvaluation(key, context.userId, true);
        return { key, enabled: true, reason: 'Tenant in allowlist', source: 'allowlist', evaluatedAt: now };
      }
    }

    // 8. Tier check
    if (flag.allowedTiers.length > 0 && context?.tier) {
      if (!flag.allowedTiers.includes(context.tier)) {
        this.recordEvaluation(key, context.userId, false);
        return { key, enabled: false, reason: `Tier '${context.tier}' not allowed`, source: 'tier', evaluatedAt: now };
      }
    }

    // 9. Gradual rollout
    if (flag.status === 'gradual_rollout') {
      const userId = context?.userId ?? 'anonymous';
      const hash = this.hashForRollout(key, userId);
      const enabled = hash < flag.rolloutPercentage;
      this.recordEvaluation(key, context?.userId, enabled);
      return {
        key, enabled,
        reason: enabled ? `Rollout: in ${flag.rolloutPercentage}%` : `Rollout: outside ${flag.rolloutPercentage}%`,
        source: 'rollout', evaluatedAt: now,
      };
    }

    // 10. Default: enabled
    const enabled = flag.status === 'enabled';
    this.recordEvaluation(key, context?.userId, enabled);
    return { key, enabled, reason: enabled ? 'Flag enabled' : 'Flag in unknown state', source: 'default', evaluatedAt: now };
  }

  evaluateAll(context?: FlagEvaluationContext): Map<string, boolean> {
    const results = new Map<string, boolean>();
    for (const key of this.flags.keys()) {
      results.set(key, this.isEnabled(key, context));
    }
    return results;
  }

  // -----------------------------------------------------------------------
  // Rollout hash
  // -----------------------------------------------------------------------

  private hashForRollout(key: string, userId: string): number {
    const combined = `${key}:${userId}`;
    let hash = 0;
    for (let i = 0; i < combined.length; i++) {
      const char = combined.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash |= 0;
    }
    return Math.abs(hash) % 100;
  }

  // -----------------------------------------------------------------------
  // Usage tracking
  // -----------------------------------------------------------------------

  private recordEvaluation(key: string, userId: string | undefined, enabled: boolean): void {
    const stats = this.usageStats.get(key);
    if (stats) {
      stats.totalEvaluations++;
      if (enabled) stats.enabledCount++; else stats.disabledCount++;
      stats.enabledPercentage = stats.totalEvaluations > 0
        ? Math.round((stats.enabledCount / stats.totalEvaluations) * 10000) / 100 : 0;
      stats.lastEvaluated = new Date().toISOString();
      if (userId) stats.uniqueUsers.add(userId);
    }

    const entry: { key: string; userId?: string; enabled: boolean; timestamp: string } = {
      key,
      enabled,
      timestamp: new Date().toISOString(),
    };
    if (userId !== undefined) entry.userId = userId;
    this.evaluationLog.push(entry);
    if (this.evaluationLog.length > 10000) this.evaluationLog.splice(0, 5000);
  }

  getUsageStats(key: string): FlagUsageStats | undefined {
    return this.usageStats.get(key);
  }

  // -----------------------------------------------------------------------
  // Bulk operations
  // -----------------------------------------------------------------------

  enableAll(keys: string[]): void {
    for (const key of keys) {
      const flag = this.flags.get(key);
      if (flag) { flag.status = 'enabled'; flag.updatedAt = new Date().toISOString(); }
    }
  }

  disableAll(keys: string[]): void {
    for (const key of keys) {
      const flag = this.flags.get(key);
      if (flag) { flag.status = 'disabled'; flag.updatedAt = new Date().toISOString(); }
    }
  }

  // -----------------------------------------------------------------------
  // Predefined platform flags
  // -----------------------------------------------------------------------

  registerPlatformFlags(): void {
    const platformFlags = [
      { key: 'agent_v2', name: 'Agent V2 Engine', description: 'New intelligent agent execution engine', tags: ['agent', 'experimental'] },
      { key: 'plugin_marketplace', name: 'Plugin Marketplace', description: 'Community plugin marketplace', tags: ['marketplace'] },
      { key: 'advanced_analytics', name: 'Advanced Analytics', description: 'Enhanced analytics dashboard with ML insights', tags: ['analytics'], allowedTiers: ['pro', 'team', 'enterprise'] },
      { key: 'team_collaboration', name: 'Team Collaboration', description: 'Real-time team collaboration features', tags: ['collaboration'], allowedTiers: ['team', 'enterprise'] },
      { key: 'custom_domains', name: 'Custom Domains', description: 'Custom domain mapping for tenants', tags: ['enterprise'], allowedTiers: ['enterprise'] },
      { key: 'api_v2', name: 'API V2', description: 'Next-generation REST & GraphQL API', tags: ['api', 'experimental'] },
      { key: 'workflow_automation', name: 'Workflow Automation', description: 'Event-driven workflow engine', tags: ['automation'] },
      { key: 'sso_saml', name: 'SSO/SAML', description: 'Single sign-on with SAML 2.0', tags: ['security', 'enterprise'], allowedTiers: ['enterprise'] },
      { key: 'usage_alerts', name: 'Usage Alerts', description: 'Automated usage threshold alerts', tags: ['billing'] },
      { key: 'context_streaming', name: 'Context Streaming', description: 'Real-time context streaming via WebSocket', tags: ['experimental'] },
    ];

    for (const flag of platformFlags) {
      if (!this.flags.has(flag.key)) {
        this.createFlag({ ...flag, status: 'disabled' });
      }
    }

    log.info('Platform feature flags registered', { count: platformFlags.length });
  }

  // -----------------------------------------------------------------------
  // Stats
  // -----------------------------------------------------------------------

  getStats(): {
    totalFlags: number;
    enabledFlags: number;
    disabledFlags: number;
    killedFlags: number;
    totalEvaluations: number;
  } {
    let enabled = 0, disabled = 0, killed = 0, totalEvals = 0;
    for (const flag of this.flags.values()) {
      if (flag.killed) killed++;
      else if (flag.status === 'enabled' || flag.status === 'gradual_rollout') enabled++;
      else disabled++;
    }
    for (const stats of this.usageStats.values()) totalEvals += stats.totalEvaluations;
    return { totalFlags: this.flags.size, enabledFlags: enabled, disabledFlags: disabled, killedFlags: killed, totalEvaluations: totalEvals };
  }

  private getFlagOrThrow(key: string): FeatureFlag {
    const flag = this.flags.get(key);
    if (!flag) throw new Error(`Feature flag '${key}' not found`);
    return flag;
  }
}

let _engine: FeatureFlagEngine | null = null;
export function getFeatureFlagEngine(): FeatureFlagEngine {
  if (!_engine) { _engine = new FeatureFlagEngine(); _engine.registerPlatformFlags(); }
  return _engine;
}
export function resetFeatureFlagEngine(): void { _engine = null; }
