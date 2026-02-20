/**
 * Layered Configuration Loader
 *
 * Resolves configuration by merging layers (highest priority first):
 *   1. Environment variables (CAD_*)
 *   2. Project config file (.cad/config.yaml)
 *   3. User home config (~/.cad/config.yaml)
 *   4. Programmatic overrides
 *   5. Schema defaults
 *
 * All configuration is validated through Zod schemas defined in configSchema.ts.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { parse as parseYaml } from 'yaml';
import { AppConfigSchema, type AppConfig } from './configSchema.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface ConfigLoadOptions {
  /** Explicit project root; skips discovery if set. */
  projectRoot?: string;
  /** Programmatic overrides merged after file layers but before env vars. */
  overrides?: Partial<AppConfig>;
  /** If true, skip file-based config layers (useful in tests). */
  skipFiles?: boolean;
}

interface ConfigSource {
  name: string;
  data: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Env-var mapping
// ---------------------------------------------------------------------------

const ENV_MAP: Record<string, string[]> = {
  CAD_ENV: ['env'],
  CAD_PROJECT_ROOT: ['projectRoot'],
  CAD_LOG_LEVEL: ['logging', 'level'],
  CAD_LOG_FORMAT: ['logging', 'format'],
  CAD_LOG_FILE: ['logging', 'outputFile'],
  CAD_CACHE_POLICY: ['cache', 'policy'],
  CAD_CACHE_L1_MAX: ['cache', 'l1MaxEntries'],
  CAD_CACHE_L1_TTL: ['cache', 'l1TtlMs'],
  CAD_CACHE_MAX_MEMORY: ['cache', 'maxMemoryMb'],
  CAD_AGENT_PROVIDER: ['agent', 'defaultProvider'],
  CAD_AGENT_MODEL: ['agent', 'defaultModel'],
  CAD_AGENT_MAX_STEPS: ['agent', 'maxSteps'],
  CAD_AGENT_TIMEOUT: ['agent', 'timeoutMs'],
  CAD_AGENT_TOKEN_BUDGET: ['agent', 'maxTokenBudget'],
  CAD_RATE_LIMIT_ENABLED: ['rateLimit', 'enabled'],
  CAD_RATE_LIMIT_WINDOW: ['rateLimit', 'windowMs'],
  CAD_RATE_LIMIT_MAX: ['rateLimit', 'maxRequestsPerWindow'],
  CAD_SECURITY_AUDIT_LOG: ['security', 'enableAuditLog'],
  CAD_SECURITY_MAX_BODY: ['security', 'maxRequestBodyBytes'],
  CAD_SECURITY_SESSION_TTL: ['security', 'sessionTtlMs'],
  CAD_SERVER_PORT: ['server', 'port'],
  CAD_SERVER_HOST: ['server', 'host'],
  CAD_QUEUE_ENABLED: ['queue', 'enabled'],
  CAD_QUEUE_CONCURRENCY: ['queue', 'maxConcurrency'],
  CAD_OBSERVABILITY_TRACING: ['observability', 'enableTracing'],
  CAD_OBSERVABILITY_METRICS: ['observability', 'enableMetrics'],
  CAD_PLUGIN_MARKETPLACE: ['plugins', 'enableMarketplace'],
  CAD_PLUGIN_SANDBOX: ['plugins', 'sandboxEnabled'],
};

/**
 * Coerce a raw env-var string into a primitive suitable for the schema.
 */
function coerceEnvValue(raw: string): unknown {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  const num = Number(raw);
  if (raw.length > 0 && !Number.isNaN(num)) return num;
  return raw;
}

/**
 * Set a nested property in an object from a path array.
 */
function setNested(obj: Record<string, unknown>, pathParts: string[], value: unknown): void {
  let current = obj;
  for (let i = 0; i < pathParts.length - 1; i++) {
    const key = pathParts[i]!;
    if (!(key in current) || typeof current[key] !== 'object' || current[key] === null) {
      current[key] = {};
    }
    current = current[key] as Record<string, unknown>;
  }
  const lastKey = pathParts[pathParts.length - 1]!;
  current[lastKey] = value;
}

/**
 * Build a partial config object from environment variables.
 */
function readEnvLayer(): Record<string, unknown> {
  const layer: Record<string, unknown> = {};
  for (const [envKey, configPath] of Object.entries(ENV_MAP)) {
    const raw = process.env[envKey];
    if (raw !== undefined && raw.length > 0) {
      setNested(layer, configPath, coerceEnvValue(raw));
    }
  }
  return layer;
}

// ---------------------------------------------------------------------------
// YAML file reader
// ---------------------------------------------------------------------------

async function tryReadYaml(filePath: string): Promise<Record<string, unknown> | null> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = parseYaml(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Deep merge (shallow-object-level merge, arrays are replaced)
// ---------------------------------------------------------------------------

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function deepMerge(
  base: Record<string, unknown>,
  override: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...base };
  for (const key of Object.keys(override)) {
    const baseVal = result[key];
    const overVal = override[key];
    if (isPlainObject(baseVal) && isPlainObject(overVal)) {
      result[key] = deepMerge(baseVal, overVal);
    } else if (overVal !== undefined) {
      result[key] = overVal;
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// Project root discovery
// ---------------------------------------------------------------------------

async function discoverProjectRoot(startDir?: string): Promise<string | undefined> {
  let dir = startDir ?? process.cwd();
  const root = path.parse(dir).root;
  while (true) {
    const cadDir = path.join(dir, '.cad');
    try {
      const stat = await fs.stat(cadDir);
      if (stat.isDirectory()) return dir;
    } catch {
      // not found, continue up
    }
    const parent = path.dirname(dir);
    if (parent === dir || parent === root) break;
    dir = parent;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

let _cachedConfig: AppConfig | null = null;
let _configLoadedAt = 0;
const CONFIG_CACHE_TTL_MS = 30_000;

/**
 * Load and validate the application configuration.
 *
 * Layers are merged in lowest-to-highest priority:
 *   defaults → user config → project config → overrides → env vars
 *
 * The result is cached for 30 seconds to avoid repeated file reads.
 */
export async function loadConfig(options: ConfigLoadOptions = {}): Promise<AppConfig> {
  // Return cached if fresh
  if (_cachedConfig && Date.now() - _configLoadedAt < CONFIG_CACHE_TTL_MS) {
    return _cachedConfig;
  }

  const sources: ConfigSource[] = [];

  if (!options.skipFiles) {
    // User home config
    const homeConfig = path.join(os.homedir(), '.cad', 'config.yaml');
    const homeData = await tryReadYaml(homeConfig);
    if (homeData) sources.push({ name: 'user-home', data: homeData });

    // Project config
    const projectRoot = options.projectRoot ?? await discoverProjectRoot();
    if (projectRoot) {
      const projectConfig = path.join(projectRoot, '.cad', 'config.yaml');
      const projectData = await tryReadYaml(projectConfig);
      if (projectData) {
        projectData['projectRoot'] = projectRoot;
        sources.push({ name: 'project', data: projectData });
      } else {
        // Still set projectRoot even without a config file
        sources.push({ name: 'project-root', data: { projectRoot } });
      }
    }
  }

  // Programmatic overrides
  if (options.overrides) {
    sources.push({ name: 'overrides', data: options.overrides as Record<string, unknown> });
  }

  // Environment variables (highest file-layer priority)
  const envLayer = readEnvLayer();
  if (Object.keys(envLayer).length > 0) {
    sources.push({ name: 'env', data: envLayer });
  }

  // Merge all layers
  let merged: Record<string, unknown> = {};
  for (const source of sources) {
    merged = deepMerge(merged, source.data);
  }

  // Validate and apply defaults from schema
  const result = AppConfigSchema.parse(merged);

  _cachedConfig = result;
  _configLoadedAt = Date.now();

  return result;
}

/**
 * Retrieve the current config synchronously (returns cached or default).
 * Use `loadConfig()` for the async, fully resolved version.
 */
export function getConfig(): AppConfig {
  if (_cachedConfig) return _cachedConfig;
  return AppConfigSchema.parse({});
}

/**
 * Force-clear the config cache. Useful in tests or after config file changes.
 */
export function clearConfigCache(): void {
  _cachedConfig = null;
  _configLoadedAt = 0;
}

/**
 * Get a list of all recognized CAD_* env vars.
 */
export function getEnvVarDocs(): Array<{ envVar: string; configPath: string }> {
  return Object.entries(ENV_MAP).map(([envVar, pathParts]) => ({
    envVar,
    configPath: pathParts.join('.'),
  }));
}
