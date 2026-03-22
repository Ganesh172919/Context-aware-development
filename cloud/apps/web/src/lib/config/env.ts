/**
 * Environment Configuration — Zod-validated environment variables.
 *
 * Schema-validated at startup; provides typed access to all Cloud config.
 */

import { z } from 'zod';

// ---------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------

const EnvSchema = z.object({
  // Supabase
  NEXT_PUBLIC_SUPABASE_URL: z.string().url().default('http://localhost:54321'),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1).optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1).optional(),

  // Stripe
  STRIPE_SECRET_KEY: z.string().min(1).optional(),
  STRIPE_WEBHOOK_SECRET: z.string().min(1).optional(),
  // Legacy single-plan price (kept for backward compatibility)
  STRIPE_PRICE_PRO_MONTHLY: z.string().min(1).optional(),
  STRIPE_PRICE_ID_PRO_MONTHLY: z.string().optional(),
  STRIPE_PRICE_ID_PRO_ANNUAL: z.string().optional(),
  STRIPE_PRICE_ID_TEAM_MONTHLY: z.string().optional(),
  STRIPE_PRICE_ID_TEAM_ANNUAL: z.string().optional(),
  STRIPE_PRICE_ID_ENTERPRISE_MONTHLY: z.string().optional(),
  STRIPE_PRICE_ID_ENTERPRISE_ANNUAL: z.string().optional(),

  // App
  NEXT_PUBLIC_APP_URL: z.string().url().default('http://localhost:3000'),
  CONTEXTOS_LOCAL_BACKEND: z.enum(['supabase', 'lite']).default('supabase'),
  CONTEXTOS_INTERNAL_API_TOKEN: z.string().min(16).optional(),

  // Plugin artifact signing (optional; enables signed marketplace artifacts)
  CONTEXTOS_PLUGIN_SIGNING_PRIVATE_KEY_BASE64: z.string().min(1).optional(),
  CONTEXTOS_PLUGIN_SIGNING_PUBLIC_KEY_BASE64: z.string().min(1).optional(),

  // Feature Toggles (env-level, before DB flags are loaded)
  FEATURE_RUNNER_ONLY_EXECUTION: z.coerce.boolean().default(false),
  FEATURE_PLUGIN_SANDBOX: z.coerce.boolean().default(false),
  FEATURE_WORKFLOW_ENGINE: z.coerce.boolean().default(false),
  FEATURE_ANALYTICS_PIPELINE: z.coerce.boolean().default(false),

  // Worker
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(5),
  WORKER_POLL_INTERVAL_MS: z.coerce.number().int().min(500).max(60000).default(2000),

  // Observability
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  METRICS_ENABLED: z.coerce.boolean().default(true),
  TRACING_ENABLED: z.coerce.boolean().default(false),

  // Node
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development')
});

type ParsedEnvConfig = z.infer<typeof EnvSchema>;

export type EnvConfig = Omit<
  ParsedEnvConfig,
  'NEXT_PUBLIC_SUPABASE_ANON_KEY' | 'SUPABASE_SERVICE_ROLE_KEY'
> & {
  NEXT_PUBLIC_SUPABASE_ANON_KEY: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
};

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _config: EnvConfig | null = null;

function isPlaceholder(value: string): boolean {
  return /placeholder/i.test(value) || /^changeme$/i.test(value);
}

function assertProdNonPlaceholder(name: string, value: string | null | undefined): void {
  const trimmed = String(value ?? '').trim();
  if (!trimmed) throw new Error(`Missing required env var: ${name}`);
  if (isPlaceholder(trimmed)) throw new Error(`Invalid placeholder value for env var: ${name}`);
}

function assertProductionConfig(config: EnvConfig): void {
  if (config.NODE_ENV !== 'production') return;

  assertProdNonPlaceholder('NEXT_PUBLIC_SUPABASE_URL', config.NEXT_PUBLIC_SUPABASE_URL);
  if (config.CONTEXTOS_LOCAL_BACKEND !== 'lite') {
    assertProdNonPlaceholder(
      'NEXT_PUBLIC_SUPABASE_ANON_KEY',
      config.NEXT_PUBLIC_SUPABASE_ANON_KEY
    );
    assertProdNonPlaceholder('SUPABASE_SERVICE_ROLE_KEY', config.SUPABASE_SERVICE_ROLE_KEY);
  }
  assertProdNonPlaceholder('CONTEXTOS_INTERNAL_API_TOKEN', config.CONTEXTOS_INTERNAL_API_TOKEN);

  // Stripe may be intentionally disabled in some deployments; if any Stripe vars are set, enforce completeness.
  const stripeKey = config.STRIPE_SECRET_KEY?.trim() || '';
  const webhook = config.STRIPE_WEBHOOK_SECRET?.trim() || '';
  const anyStripe =
    stripeKey.length > 0 ||
    webhook.length > 0 ||
    Boolean(config.STRIPE_PRICE_PRO_MONTHLY) ||
    Boolean(config.STRIPE_PRICE_ID_PRO_MONTHLY) ||
    Boolean(config.STRIPE_PRICE_ID_TEAM_MONTHLY) ||
    Boolean(config.STRIPE_PRICE_ID_ENTERPRISE_MONTHLY);
  if (anyStripe) {
    assertProdNonPlaceholder('STRIPE_SECRET_KEY', stripeKey);
    assertProdNonPlaceholder('STRIPE_WEBHOOK_SECRET', webhook);
  }

  const signingPrivate = config.CONTEXTOS_PLUGIN_SIGNING_PRIVATE_KEY_BASE64?.trim() || '';
  const signingPublic = config.CONTEXTOS_PLUGIN_SIGNING_PUBLIC_KEY_BASE64?.trim() || '';
  const anySigning = signingPrivate.length > 0 || signingPublic.length > 0;
  if (anySigning) {
    assertProdNonPlaceholder('CONTEXTOS_PLUGIN_SIGNING_PRIVATE_KEY_BASE64', signingPrivate);
    assertProdNonPlaceholder('CONTEXTOS_PLUGIN_SIGNING_PUBLIC_KEY_BASE64', signingPublic);
  }
}

/**
 * Parse and validate environment variables. Memoized after first call.
 * Throws on validation failure with detailed error messages.
 */
export function getEnvConfig(): EnvConfig {
  if (_config) return _config;

  const raw = { ...process.env } as Record<string, string | undefined>;
  if (!raw.CONTEXTOS_INTERNAL_API_TOKEN && raw.INTERNAL_API_TOKEN) {
    raw.CONTEXTOS_INTERNAL_API_TOKEN = raw.INTERNAL_API_TOKEN;
  }
  const result = EnvSchema.safeParse(raw);

  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => `  ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Environment configuration validation failed:\n${issues}`);
  }

  const liteMode = result.data.CONTEXTOS_LOCAL_BACKEND === 'lite';
  const resolved: EnvConfig = {
    ...result.data,
    NEXT_PUBLIC_SUPABASE_ANON_KEY:
      result.data.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
      (liteMode ? 'contextos-lite-anon-key' : ''),
    SUPABASE_SERVICE_ROLE_KEY:
      result.data.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
      (liteMode ? 'contextos-lite-service-role-key' : '')
  };

  if (!liteMode) {
    if (!resolved.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
      throw new Error('Environment configuration validation failed:\n  NEXT_PUBLIC_SUPABASE_ANON_KEY: Required');
    }
    if (!resolved.SUPABASE_SERVICE_ROLE_KEY) {
      throw new Error('Environment configuration validation failed:\n  SUPABASE_SERVICE_ROLE_KEY: Required');
    }
  }

  assertProductionConfig(resolved);
  _config = resolved;
  return _config;
}

/**
 * Check if we're in production.
 */
export function isProduction(): boolean {
  return getEnvConfig().NODE_ENV === 'production';
}

/**
 * Check if Stripe is configured (keys present).
 */
export function isStripeConfigured(): boolean {
  const config = getEnvConfig();
  return Boolean(config.STRIPE_SECRET_KEY && config.STRIPE_WEBHOOK_SECRET);
}

/**
 * Reset cached config (for testing).
 */
export function resetEnvConfig(): void {
  _config = null;
}
