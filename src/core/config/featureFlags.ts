/**
 * Feature Flag System
 *
 * Supports:
 *  - Boolean flags (on/off)
 *  - Percentage rollout (gradual release)
 *  - User-segment targeting (by tier, user ID, team)
 *  - Local file-based flags (.cad/flags.yaml)
 *  - Programmatic overrides (for tests / admin)
 *
 * Flag evaluation is deterministic for a given (flag, userId) pair
 * using consistent hashing for percentage rollouts.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import type { SubscriptionTier } from './configSchema.js';

// ---------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------

const TargetingRuleSchema = z.object({
  tiers: z.array(z.string()).optional(),
  userIds: z.array(z.string()).optional(),
  teams: z.array(z.string()).optional(),
});

const FeatureFlagDefinitionSchema = z.object({
  /** Human-readable description of the flag. */
  description: z.string().default(''),
  /** Whether the flag is globally enabled (before targeting). */
  enabled: z.boolean().default(false),
  /** Percentage rollout: 0-100. Only evaluated when enabled=true. */
  percentage: z.number().min(0).max(100).default(100),
  /** Targeting rules. If present, user must match at least one rule. */
  targeting: TargetingRuleSchema.optional(),
  /** Override value (takes precedence over all other evaluation). */
  override: z.boolean().optional(),
});

type FeatureFlagDefinition = z.infer<typeof FeatureFlagDefinitionSchema>;

const FlagFileSchema = z.record(z.string(), FeatureFlagDefinitionSchema);

// ---------------------------------------------------------------------------
// Evaluation context
// ---------------------------------------------------------------------------

export interface FlagEvalContext {
  userId?: string;
  tier?: SubscriptionTier;
  teamId?: string;
}

// ---------------------------------------------------------------------------
// Consistent hashing for percentage rollouts
// ---------------------------------------------------------------------------

function hashToPercent(flagName: string, userId: string): number {
  const hash = createHash('sha256').update(`${flagName}:${userId}`).digest();
  // Use first 4 bytes as uint32, mod 10000 for 2-decimal precision
  const value = hash.readUInt32BE(0) % 10000;
  return value / 100; // 0.00 – 99.99
}

// ---------------------------------------------------------------------------
// Flag Store
// ---------------------------------------------------------------------------

export class FeatureFlagStore {
  private flags: Map<string, FeatureFlagDefinition> = new Map();
  private overrides: Map<string, boolean> = new Map();
  private loadedAt = 0;
  private readonly ttlMs: number;

  constructor(options?: { ttlMs?: number }) {
    this.ttlMs = options?.ttlMs ?? 60_000;
  }

  /**
   * Load flags from a YAML file (usually .cad/flags.yaml).
   */
  async loadFromFile(filePath: string): Promise<number> {
    try {
      const raw = await fs.readFile(filePath, 'utf8');
      const parsed = parseYaml(raw);
      if (!parsed || typeof parsed !== 'object') return 0;

      const validated = FlagFileSchema.parse(parsed);
      this.flags.clear();
      for (const [name, def] of Object.entries(validated)) {
        this.flags.set(name, def);
      }
      this.loadedAt = Date.now();
      return this.flags.size;
    } catch {
      return 0;
    }
  }

  /**
   * Load flags from a directory's .cad/flags.yaml.
   */
  async loadFromProject(projectRoot: string): Promise<number> {
    return this.loadFromFile(path.join(projectRoot, '.cad', 'flags.yaml'));
  }

  /**
   * Register flags programmatically.
   */
  registerFlags(flags: Record<string, Partial<FeatureFlagDefinition>>): void {
    for (const [name, partial] of Object.entries(flags)) {
      const existing = this.flags.get(name);
      const merged = { ...existing, ...partial };
      this.flags.set(name, FeatureFlagDefinitionSchema.parse(merged));
    }
  }

  /**
   * Set a hard override for a flag (useful in tests / admin consoles).
   * Overrides take precedence over all other evaluation logic.
   */
  setOverride(flagName: string, value: boolean): void {
    this.overrides.set(flagName, value);
  }

  /**
   * Remove a previously set override.
   */
  clearOverride(flagName: string): void {
    this.overrides.delete(flagName);
  }

  /**
   * Clear all overrides.
   */
  clearAllOverrides(): void {
    this.overrides.clear();
  }

  /**
   * Evaluate whether a flag is enabled for the given context.
   *
   * Evaluation order:
   *   1. Hard override → return immediately
   *   2. Flag not found → false
   *   3. Flag.override is set → return it
   *   4. Flag.enabled is false → false
   *   5. Targeting rules (if present) → user must match at least one
   *   6. Percentage rollout → consistent hash check
   */
  isEnabled(flagName: string, context: FlagEvalContext = {}): boolean {
    // 1. Hard override
    const hardOverride = this.overrides.get(flagName);
    if (hardOverride !== undefined) return hardOverride;

    // 2. Flag not found
    const flag = this.flags.get(flagName);
    if (!flag) return false;

    // 3. Definition-level override
    if (flag.override !== undefined) return flag.override;

    // 4. Global enabled check
    if (!flag.enabled) return false;

    // 5. Targeting rules
    if (flag.targeting) {
      const { tiers, userIds, teams } = flag.targeting;
      let matched = false;

      if (tiers && tiers.length > 0) {
        if (context.tier && tiers.includes(context.tier)) matched = true;
      }
      if (userIds && userIds.length > 0) {
        if (context.userId && userIds.includes(context.userId)) matched = true;
      }
      if (teams && teams.length > 0) {
        if (context.teamId && teams.includes(context.teamId)) matched = true;
      }

      // If targeting is defined but no rules matched, deny
      const hasAnyRules =
        (tiers && tiers.length > 0) ||
        (userIds && userIds.length > 0) ||
        (teams && teams.length > 0);
      if (hasAnyRules && !matched) return false;
    }

    // 6. Percentage rollout
    if (flag.percentage < 100) {
      const userId = context.userId ?? 'anonymous';
      const percent = hashToPercent(flagName, userId);
      return percent < flag.percentage;
    }

    return true;
  }

  /**
   * Get all registered flag names.
   */
  listFlags(): string[] {
    return Array.from(this.flags.keys()).sort();
  }

  /**
   * Get a flag definition (for debugging / admin UI).
   */
  getFlag(name: string): FeatureFlagDefinition | undefined {
    return this.flags.get(name);
  }

  /**
   * Check if the flag store needs reloading.
   */
  isStale(): boolean {
    return Date.now() - this.loadedAt > this.ttlMs;
  }

  /**
   * Get evaluation summary for all flags (admin / diagnostics).
   */
  evaluateAll(context: FlagEvalContext = {}): Record<string, boolean> {
    const result: Record<string, boolean> = {};
    for (const name of this.flags.keys()) {
      result[name] = this.isEnabled(name, context);
    }
    return result;
  }
}

// ---------------------------------------------------------------------------
// Well-known flag names (system flags)
// ---------------------------------------------------------------------------

export const SYSTEM_FLAGS = {
  CLOUD_SYNC: 'cloud.sync',
  AGENT_V2: 'agent.v2',
  PLUGIN_MARKETPLACE: 'plugin.marketplace',
  TEAM_FEATURES: 'team.features',
  ADVANCED_ANALYTICS: 'analytics.advanced',
  BILLING_ENFORCEMENT: 'billing.enforcement',
  RATE_LIMITING: 'rateLimit.enabled',
  AUDIT_LOG: 'security.auditLog',
  SEMANTIC_SEARCH_V2: 'search.semanticV2',
  BACKGROUND_JOBS: 'queue.backgroundJobs',
} as const;

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _defaultStore: FeatureFlagStore | null = null;

export function getFeatureFlagStore(): FeatureFlagStore {
  if (!_defaultStore) {
    _defaultStore = new FeatureFlagStore();
  }
  return _defaultStore;
}

export function resetFeatureFlagStore(): void {
  _defaultStore = null;
}
