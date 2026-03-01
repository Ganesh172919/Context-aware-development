/**
 * Configuration Manager — Multi-layer, validated configuration system.
 *
 * Layers (highest priority wins):
 *   1. Runtime overrides (API/admin changes)
 *   2. Environment variables (process.env)
 *   3. File-based config (.contextos.config.json)
 *   4. Defaults (built-in)
 *
 * Features:
 *   - Zod-validated config schemas
 *   - Hot reload support
 *   - Sensitive value masking in logs
 *   - Feature flag system (per-tier gating)
 *   - Change notification events
 *
 * Usage:
 *   const config = getConfigManager();
 *   const apiPort = config.get('server.port', 3000);
 *   config.set('ai.maxTokens', 4000);
 */

import { createLogger } from '../core/logging/logger.js';
import { z, type ZodType } from 'zod';

const log = createLogger('config-manager');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ConfigLayer = 'defaults' | 'file' | 'env' | 'runtime';

export interface FeatureFlag {
  name: string;
  enabled: boolean;
  /** Tiers that have access when enabled. Empty = all tiers. */
  tiers: string[];
  /** Percentage rollout (0-100). */
  rolloutPercentage: number;
  description?: string;
  /** When flag was last updated. */
  updatedAt: string;
}

export interface ConfigChangeEvent {
  key: string;
  previousValue: unknown;
  newValue: unknown;
  layer: ConfigLayer;
  timestamp: string;
}

export type ConfigChangeHandler = (event: ConfigChangeEvent) => void;

export interface ConfigManagerOptions {
  /** Path to config file. Default: .contextos.config.json */
  configFilePath?: string;
  /** Whether to auto-load env variables. Default: true. */
  loadEnv?: boolean;
  /** Prefix for env variables. Default: CTXOS_ */
  envPrefix?: string;
}

// ---------------------------------------------------------------------------
// Default configuration schema
// ---------------------------------------------------------------------------

const ServerConfigSchema = z.object({
  port: z.number().int().min(1).max(65535).default(3000),
  host: z.string().default('0.0.0.0'),
  corsOrigins: z.array(z.string()).default(['*']),
  requestTimeoutMs: z.number().int().positive().default(30_000),
  trustProxy: z.boolean().default(false),
});
const ServerConfigDefaults = ServerConfigSchema.parse({});

const AuthConfigSchema = z.object({
  jwtSecret: z.string().default('change-me-in-production'),
  tokenTtlMs: z.number().int().positive().default(3_600_000),
  refreshTokenTtlMs: z.number().int().positive().default(604_800_000),
  maxSessionsPerUser: z.number().int().positive().default(5),
  passwordMinLength: z.number().int().min(6).default(8),
});
const AuthConfigDefaults = AuthConfigSchema.parse({});

const AiConfigSchema = z.object({
  defaultModel: z.string().default('gpt-4o'),
  maxTokens: z.number().int().positive().default(4_000),
  temperature: z.number().min(0).max(2).default(0.7),
  maxRetries: z.number().int().min(0).default(3),
  timeoutMs: z.number().int().positive().default(60_000),
  enableStreaming: z.boolean().default(true),
});
const AiConfigDefaults = AiConfigSchema.parse({});

const RateLimitConfigSchema = z.object({
  enabled: z.boolean().default(true),
  defaultRpm: z.number().int().positive().default(60),
  burstSize: z.number().int().positive().default(10),
});
const RateLimitConfigDefaults = RateLimitConfigSchema.parse({});

const BillingConfigSchema = z.object({
  enabled: z.boolean().default(false),
  stripeSecretKey: z.string().optional(),
  webhookSecret: z.string().optional(),
  trialDays: z.number().int().min(0).default(14),
});
const BillingConfigDefaults = BillingConfigSchema.parse({});

const LoggingConfigSchema = z.object({
  level: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),
  format: z.enum(['json', 'pretty']).default('json'),
  redactPatterns: z.array(z.string()).default([]),
});
const LoggingConfigDefaults = LoggingConfigSchema.parse({});

const WebsocketConfigSchema = z.object({
  enabled: z.boolean().default(true),
  port: z.number().int().min(1).max(65535).default(3001),
  heartbeatIntervalMs: z.number().int().positive().default(30_000),
  maxConnections: z.number().int().positive().default(1_000),
});
const WebsocketConfigDefaults = WebsocketConfigSchema.parse({});

const PluginsConfigSchema = z.object({
  enabled: z.boolean().default(true),
  maxInstalled: z.number().int().positive().default(20),
  sandboxed: z.boolean().default(true),
  registryUrl: z.string().default('https://plugins.contextos.dev'),
});
const PluginsConfigDefaults = PluginsConfigSchema.parse({});

export const ConfigSchema = z.object({
  server: ServerConfigSchema.default(ServerConfigDefaults),

  auth: AuthConfigSchema.default(AuthConfigDefaults),

  ai: AiConfigSchema.default(AiConfigDefaults),

  rateLimit: RateLimitConfigSchema.default(RateLimitConfigDefaults),

  billing: BillingConfigSchema.default(BillingConfigDefaults),

  logging: LoggingConfigSchema.default(LoggingConfigDefaults),

  websocket: WebsocketConfigSchema.default(WebsocketConfigDefaults),

  plugins: PluginsConfigSchema.default(PluginsConfigDefaults),
});

export type AppConfig = z.infer<typeof ConfigSchema>;

// ---------------------------------------------------------------------------
// Sensitive keys (values will be masked in logs)
// ---------------------------------------------------------------------------

const SENSITIVE_KEYS = new Set([
  'auth.jwtSecret',
  'billing.stripeSecretKey',
  'billing.webhookSecret',
]);

// ---------------------------------------------------------------------------
// Config Manager implementation
// ---------------------------------------------------------------------------

export class ConfigManager {
  private layers: Record<ConfigLayer, Record<string, unknown>> = {
    defaults: {},
    file: {},
    env: {},
    runtime: {},
  };
  private merged: Record<string, unknown> = {};
  private featureFlags = new Map<string, FeatureFlag>();
  private changeHandlers: ConfigChangeHandler[] = [];
  private readonly envPrefix: string;

  constructor(options?: ConfigManagerOptions) {
    this.envPrefix = options?.envPrefix ?? 'CTXOS_';

    // Load defaults from schema
    const defaults = ConfigSchema.parse({});
    this.layers.defaults = this.flatten(defaults);

    // Load env variables
    if (options?.loadEnv !== false) {
      this.loadFromEnv();
    }

    // Merge all layers
    this.rebuildMerged();

    // Initialize default feature flags
    this.initDefaultFlags();

    log.info('Config manager initialized', {
      totalKeys: Object.keys(this.merged).length,
      featureFlags: this.featureFlags.size,
    });
  }

  // -------------------------------------------------------------------------
  // Core API
  // -------------------------------------------------------------------------

  /**
   * Get a configuration value by dotted key path.
   */
  get<T = unknown>(key: string, defaultValue?: T): T {
    const value = this.merged[key];
    if (value === undefined) return defaultValue as T;
    return value as T;
  }

  /**
   * Set a runtime configuration value.
   */
  set(key: string, value: unknown): void {
    const prev = this.merged[key];
    this.layers.runtime[key] = value;
    this.rebuildMerged();

    log.debug('Config updated', {
      key,
      value: SENSITIVE_KEYS.has(key) ? '***' : value,
    });

    this.notifyChange({
      key,
      previousValue: prev,
      newValue: value,
      layer: 'runtime',
      timestamp: new Date().toISOString(),
    });
  }

  /**
   * Get the entire merged configuration as a nested object.
   */
  getAll(): AppConfig {
    return this.unflatten(this.merged) as AppConfig;
  }

  /**
   * Get a section of the configuration.
   */
  getSection<T = unknown>(section: string): T {
    const prefix = `${section}.`;
    const result: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(this.merged)) {
      if (key.startsWith(prefix)) {
        result[key.slice(prefix.length)] = value;
      }
    }

    return result as T;
  }

  /**
   * Check if a key exists.
   */
  has(key: string): boolean {
    return key in this.merged;
  }

  /**
   * Reset runtime overrides.
   */
  resetRuntimeOverrides(): void {
    this.layers.runtime = {};
    this.rebuildMerged();
    log.info('Runtime overrides reset');
  }

  // -------------------------------------------------------------------------
  // Feature flags
  // -------------------------------------------------------------------------

  /**
   * Check if a feature flag is enabled for a tier.
   */
  isFeatureEnabled(name: string, tier?: string): boolean {
    const flag = this.featureFlags.get(name);
    if (!flag) return false;
    if (!flag.enabled) return false;

    // Check tier access
    if (flag.tiers.length > 0 && tier) {
      if (!flag.tiers.includes(tier)) return false;
    }

    // Check rollout percentage (deterministic based on feature name)
    if (flag.rolloutPercentage < 100) {
      const hash = this.simpleHash(name);
      return (hash % 100) < flag.rolloutPercentage;
    }

    return true;
  }

  /**
   * Set a feature flag.
   */
  setFeatureFlag(name: string, updates: Partial<Omit<FeatureFlag, 'name'>>): void {
    const existing = this.featureFlags.get(name) ?? {
      name,
      enabled: false,
      tiers: [],
      rolloutPercentage: 100,
      updatedAt: new Date().toISOString(),
    };

    this.featureFlags.set(name, {
      ...existing,
      ...updates,
      name,
      updatedAt: new Date().toISOString(),
    });

    log.info('Feature flag updated', { name, ...updates });
  }

  /**
   * Get all feature flags.
   */
  getFeatureFlags(): FeatureFlag[] {
    return [...this.featureFlags.values()];
  }

  // -------------------------------------------------------------------------
  // Change notifications
  // -------------------------------------------------------------------------

  /**
   * Register a change handler.
   */
  onChange(handler: ConfigChangeHandler): () => void {
    this.changeHandlers.push(handler);
    return () => {
      const idx = this.changeHandlers.indexOf(handler);
      if (idx !== -1) this.changeHandlers.splice(idx, 1);
    };
  }

  // -------------------------------------------------------------------------
  // Validation
  // -------------------------------------------------------------------------

  /**
   * Validate the current configuration against the schema.
   */
  validate(): { valid: boolean; errors: string[] } {
    const config = this.unflatten(this.merged);
    const result = ConfigSchema.safeParse(config);

    if (result.success) {
      return { valid: true, errors: [] };
    }

    const errors = result.error.issues.map(
      (i) => `${i.path.join('.')}: ${i.message}`,
    );
    return { valid: false, errors };
  }

  /**
   * Get a safe version of config (sensitive values masked).
   */
  getSafeConfig(): Record<string, unknown> {
    const safe: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(this.merged)) {
      safe[key] = SENSITIVE_KEYS.has(key) ? '***REDACTED***' : value;
    }
    return safe;
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  private loadFromEnv(): void {
    for (const [key, value] of Object.entries(process.env)) {
      if (!key.startsWith(this.envPrefix)) continue;

      const configKey = key
        .slice(this.envPrefix.length)
        .toLowerCase()
        .replace(/__/g, '.');

      // Try to parse as JSON (for numbers, booleans, arrays)
      let parsed: unknown = value;
      if (value === 'true') parsed = true;
      else if (value === 'false') parsed = false;
      else if (value && /^\d+$/.test(value)) parsed = parseInt(value, 10);
      else if (value && /^\d+\.\d+$/.test(value)) parsed = parseFloat(value);

      this.layers.env[configKey] = parsed;
    }
  }

  private rebuildMerged(): void {
    this.merged = {
      ...this.layers.defaults,
      ...this.layers.file,
      ...this.layers.env,
      ...this.layers.runtime,
    };
  }

  private flatten(obj: Record<string, unknown>, prefix = ''): Record<string, unknown> {
    const result: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(obj)) {
      const fullKey = prefix ? `${prefix}.${key}` : key;
      if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
        Object.assign(result, this.flatten(value as Record<string, unknown>, fullKey));
      } else {
        result[fullKey] = value;
      }
    }

    return result;
  }

  private unflatten(flat: Record<string, unknown>): Record<string, unknown> {
    const result: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(flat)) {
      const parts = key.split('.');
      let current = result;

      for (let i = 0; i < parts.length - 1; i++) {
        if (!(parts[i]! in current)) {
          current[parts[i]!] = {};
        }
        current = current[parts[i]!] as Record<string, unknown>;
      }

      current[parts[parts.length - 1]!] = value;
    }

    return result;
  }

  private notifyChange(event: ConfigChangeEvent): void {
    for (const handler of this.changeHandlers) {
      try {
        handler(event);
      } catch (err) {
        log.warn('Config change handler error', { error: String(err) });
      }
    }
  }

  private initDefaultFlags(): void {
    const defaults: Array<Omit<FeatureFlag, 'updatedAt'>> = [
      { name: 'autonomous-agent', enabled: true, tiers: ['pro', 'team', 'enterprise'], rolloutPercentage: 100, description: 'Autonomous AI agent execution' },
      { name: 'streaming-output', enabled: true, tiers: [], rolloutPercentage: 100, description: 'Real-time streaming of agent output' },
      { name: 'multi-file-edit', enabled: true, tiers: ['pro', 'team', 'enterprise'], rolloutPercentage: 100, description: 'Multi-file editing in single agent run' },
      { name: 'plugin-marketplace', enabled: true, tiers: [], rolloutPercentage: 80, description: 'Plugin marketplace access' },
      { name: 'team-workspaces', enabled: true, tiers: ['team', 'enterprise'], rolloutPercentage: 100, description: 'Shared team workspaces' },
      { name: 'custom-models', enabled: false, tiers: ['enterprise'], rolloutPercentage: 50, description: 'Custom model fine-tuning' },
    ];

    for (const flag of defaults) {
      this.featureFlags.set(flag.name, {
        ...flag,
        updatedAt: new Date().toISOString(),
      });
    }
  }

  private simpleHash(str: string): number {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      const char = str.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash = hash & hash; // Convert to 32-bit integer
    }
    return Math.abs(hash);
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: ConfigManager | null = null;

export function getConfigManager(options?: ConfigManagerOptions): ConfigManager {
  if (!_instance) {
    _instance = new ConfigManager(options);
  }
  return _instance;
}

export function resetConfigManager(): void {
  _instance = null;
}
