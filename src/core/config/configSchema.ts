/**
 * ContextOS Configuration Schema
 *
 * Type-safe configuration schemas for the entire system.
 * Uses Zod for runtime validation with TypeScript type inference.
 *
 * Configuration layering (highest priority first):
 *   1. Environment variables (CAD_*)
 *   2. Project config (.cad/config.yaml)
 *   3. User config (~/.cad/config.yaml)
 *   4. Defaults (defined here)
 */
import { z } from 'zod';

// ---------------------------------------------------------------------------
// Subscription & Tier
// ---------------------------------------------------------------------------

export const SubscriptionTierSchema = z.enum(['free', 'pro', 'team', 'enterprise']);
export type SubscriptionTier = z.infer<typeof SubscriptionTierSchema>;

export const TierLimitsSchema = z.object({
  maxContextUnits: z.number().int().min(-1).default(100),
  maxAgentRunsPerMonth: z.number().int().min(-1).default(10),
  maxApiRequestsPerMonth: z.number().int().min(-1).default(1000),
  maxPlugins: z.number().int().min(-1).default(5),
  maxTeamMembers: z.number().int().min(-1).default(1),
  maxStorageMb: z.number().min(-1).default(100),
  auditLogRetentionDays: z.number().int().min(0).default(0),
  slaPercent: z.number().min(0).max(100).default(0)
});
export type TierLimits = z.infer<typeof TierLimitsSchema>;

export const TIER_DEFAULTS: Record<SubscriptionTier, TierLimits> = {
  free: {
    maxContextUnits: 100,
    maxAgentRunsPerMonth: 10,
    maxApiRequestsPerMonth: 1_000,
    maxPlugins: 5,
    maxTeamMembers: 1,
    maxStorageMb: 100,
    auditLogRetentionDays: 0,
    slaPercent: 0
  },
  pro: {
    maxContextUnits: -1,
    maxAgentRunsPerMonth: 200,
    maxApiRequestsPerMonth: 50_000,
    maxPlugins: -1,
    maxTeamMembers: 1,
    maxStorageMb: 5_000,
    auditLogRetentionDays: 7,
    slaPercent: 0
  },
  team: {
    maxContextUnits: -1,
    maxAgentRunsPerMonth: 500,
    maxApiRequestsPerMonth: 200_000,
    maxPlugins: -1,
    maxTeamMembers: -1,
    maxStorageMb: 50_000,
    auditLogRetentionDays: 30,
    slaPercent: 99.5
  },
  enterprise: {
    maxContextUnits: -1,
    maxAgentRunsPerMonth: -1,
    maxApiRequestsPerMonth: -1,
    maxPlugins: -1,
    maxTeamMembers: -1,
    maxStorageMb: -1,
    auditLogRetentionDays: 365,
    slaPercent: 99.9
  }
};

// ---------------------------------------------------------------------------
// Logging
// ---------------------------------------------------------------------------

export const LogLevelSchema = z.enum([
  'trace',
  'debug',
  'info',
  'warn',
  'error',
  'fatal',
  'silent'
]);
export type LogLevel = z.infer<typeof LogLevelSchema>;

export const LoggingConfigSchema = z.object({
  level: LogLevelSchema.default('info'),
  format: z.enum(['json', 'pretty']).default('json'),
  outputFile: z.string().optional(),
  includeTimestamp: z.boolean().default(true),
  includeCorrelationId: z.boolean().default(true),
  redactSecrets: z.boolean().default(true),
  maxMessageLength: z.number().int().min(100).default(10_000)
});
export type LoggingConfig = z.infer<typeof LoggingConfigSchema>;

// ---------------------------------------------------------------------------
// Cache
// ---------------------------------------------------------------------------

export const CacheConfigSchema = z.object({
  policy: z.enum(['read-write', 'read-only', 'disabled']).default('read-write'),
  l1MaxEntries: z.number().int().min(0).default(500),
  l1TtlMs: z.number().int().min(0).default(5_000),
  l2TtlMs: z.number().int().min(0).default(300_000),
  maxMemoryMb: z.number().min(0).default(80)
});
export type CacheConfig = z.infer<typeof CacheConfigSchema>;

// ---------------------------------------------------------------------------
// Agent
// ---------------------------------------------------------------------------

export const AgentConfigSchema = z.object({
  defaultProvider: z.enum(['openai', 'anthropic', 'google', 'local']).default('openai'),
  defaultModel: z.string().default('gpt-4o'),
  modelPreference: z.enum(['balanced', 'quality', 'cost']).default('balanced'),
  maxSteps: z.number().int().min(1).max(100).default(20),
  maxRepairAttempts: z.number().int().min(0).max(10).default(3),
  timeoutMs: z.number().int().min(5000).default(300_000),
  enableMemoryPersistence: z.boolean().default(true),
  enableSafetyChecks: z.boolean().default(true),
  sandboxExecution: z.boolean().default(true),
  maxTokenBudget: z.number().int().min(1000).default(100_000)
});
export type AgentConfig = z.infer<typeof AgentConfigSchema>;

// ---------------------------------------------------------------------------
// Rate Limiting
// ---------------------------------------------------------------------------

export const RateLimitConfigSchema = z.object({
  enabled: z.boolean().default(true),
  windowMs: z.number().int().min(1000).default(60_000),
  maxRequestsPerWindow: z.number().int().min(1).default(100),
  burstMultiplier: z.number().min(1).default(1.5),
  keyStrategy: z.enum(['user', 'api-key', 'ip', 'combined']).default('combined')
});
export type RateLimitConfig = z.infer<typeof RateLimitConfigSchema>;

// ---------------------------------------------------------------------------
// Security
// ---------------------------------------------------------------------------

export const SecurityConfigSchema = z.object({
  enableAuditLog: z.boolean().default(true),
  enableCsrf: z.boolean().default(true),
  maxRequestBodyBytes: z
    .number()
    .int()
    .min(1024)
    .default(10 * 1024 * 1024),
  allowedOrigins: z.array(z.string()).default(['*']),
  apiKeyHashAlgorithm: z.enum(['sha256', 'sha512']).default('sha256'),
  sessionTtlMs: z
    .number()
    .int()
    .min(60_000)
    .default(24 * 60 * 60 * 1000),
  maxFailedAuthAttempts: z.number().int().min(1).default(5),
  lockoutDurationMs: z
    .number()
    .int()
    .min(60_000)
    .default(15 * 60 * 1000)
});
export type SecurityConfig = z.infer<typeof SecurityConfigSchema>;

// ---------------------------------------------------------------------------
// Observability
// ---------------------------------------------------------------------------

export const ObservabilityConfigSchema = z.object({
  enableTracing: z.boolean().default(false),
  enableMetrics: z.boolean().default(true),
  healthCheckIntervalMs: z.number().int().min(5000).default(30_000),
  metricsFlushIntervalMs: z.number().int().min(1000).default(10_000),
  traceSamplingRate: z.number().min(0).max(1).default(0.1)
});
export type ObservabilityConfig = z.infer<typeof ObservabilityConfigSchema>;

// ---------------------------------------------------------------------------
// Queue / Background Jobs
// ---------------------------------------------------------------------------

export const QueueConfigSchema = z.object({
  enabled: z.boolean().default(true),
  maxConcurrency: z.number().int().min(1).default(5),
  defaultRetries: z.number().int().min(0).default(3),
  retryBackoffMs: z.number().int().min(100).default(1000),
  retryBackoffMultiplier: z.number().min(1).default(2),
  maxRetryBackoffMs: z.number().int().min(1000).default(300_000),
  deadLetterAfterRetries: z.number().int().min(1).default(5),
  pollIntervalMs: z.number().int().min(100).default(5000),
  jobTimeoutMs: z.number().int().min(5000).default(600_000)
});
export type QueueConfig = z.infer<typeof QueueConfigSchema>;

// ---------------------------------------------------------------------------
// Plugin System
// ---------------------------------------------------------------------------

export const PluginConfigSchema = z.object({
  enableMarketplace: z.boolean().default(false),
  sandboxEnabled: z.boolean().default(true),
  maxPlugins: z.number().int().min(0).default(20),
  timeoutMs: z.number().int().min(1000).default(30_000),
  allowNetworkAccess: z.boolean().default(false),
  trustedPublishers: z.array(z.string()).default([])
});
export type PluginConfig = z.infer<typeof PluginConfigSchema>;

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------

export const ServerConfigSchema = z.object({
  port: z.number().int().min(1).max(65535).default(3000),
  host: z.string().default('0.0.0.0'),
  corsEnabled: z.boolean().default(true),
  trustProxy: z.boolean().default(false),
  gracefulShutdownMs: z.number().int().min(1000).default(30_000)
});
export type ServerConfig = z.infer<typeof ServerConfigSchema>;

// ---------------------------------------------------------------------------
// Root Config
// ---------------------------------------------------------------------------

const DEFAULT_LOGGING = LoggingConfigSchema.parse({});
const DEFAULT_CACHE = CacheConfigSchema.parse({});
const DEFAULT_AGENT = AgentConfigSchema.parse({});
const DEFAULT_RATE_LIMIT = RateLimitConfigSchema.parse({});
const DEFAULT_SECURITY = SecurityConfigSchema.parse({});
const DEFAULT_OBSERVABILITY = ObservabilityConfigSchema.parse({});
const DEFAULT_QUEUE = QueueConfigSchema.parse({});
const DEFAULT_PLUGINS = PluginConfigSchema.parse({});
const DEFAULT_SERVER = ServerConfigSchema.parse({});

export const AppConfigSchema = z.object({
  env: z.enum(['development', 'staging', 'production', 'test']).default('development'),
  projectRoot: z.string().optional(),
  logging: LoggingConfigSchema.default(DEFAULT_LOGGING),
  cache: CacheConfigSchema.default(DEFAULT_CACHE),
  agent: AgentConfigSchema.default(DEFAULT_AGENT),
  rateLimit: RateLimitConfigSchema.default(DEFAULT_RATE_LIMIT),
  security: SecurityConfigSchema.default(DEFAULT_SECURITY),
  observability: ObservabilityConfigSchema.default(DEFAULT_OBSERVABILITY),
  queue: QueueConfigSchema.default(DEFAULT_QUEUE),
  plugins: PluginConfigSchema.default(DEFAULT_PLUGINS),
  server: ServerConfigSchema.default(DEFAULT_SERVER)
});
export type AppConfig = z.infer<typeof AppConfigSchema>;

/**
 * Default configuration — used as the final fallback layer.
 */
export function defaultConfig(): AppConfig {
  return AppConfigSchema.parse({});
}
