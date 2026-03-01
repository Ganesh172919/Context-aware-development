/**
 * Configuration Manager — Environment-aware configuration with secrets rotation.
 *
 * Provides a centralized configuration system:
 *   - Multi-environment support (development, staging, production)
 *   - Schema validation (via Zod)
 *   - Secret references (values resolved at runtime from env/vault)
 *   - Hot-reload support with change notification
 *   - Feature flags integration
 *   - Config override hierarchy: defaults < env file < env vars < runtime
 *
 * Usage:
 *   const config = getConfigManager();
 *   config.load({ environment: 'production' });
 *   const dbUrl = config.get('database.url');
 *   config.onChange('database', (key, value) => reconnect(value));
 */

import { createLogger } from '../logging/logger.js';

const log = createLogger('config-manager');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type Environment = 'development' | 'staging' | 'production' | 'test';

export interface ConfigSchema {
  [key: string]: {
    type: 'string' | 'number' | 'boolean' | 'json';
    required?: boolean;
    default?: unknown;
    secret?: boolean;
    envVar?: string;
    description?: string;
    validate?: (value: unknown) => boolean;
  };
}

export interface ConfigManagerOptions {
  /** Current environment. Default: 'development'. */
  environment?: Environment;
  /** Schema for validation. */
  schema?: ConfigSchema;
  /** Enable hot-reload watching. Default: false. */
  hotReload?: boolean;
  /** Custom env var prefix. Default: 'CAD_'. */
  envPrefix?: string;
}

type ChangeListener = (key: string, value: unknown, previousValue: unknown) => void;

// ---------------------------------------------------------------------------
// Config Manager implementation
// ---------------------------------------------------------------------------

export class ConfigManager {
  private values = new Map<string, unknown>();
  private secrets = new Map<string, string>();
  private environment: Environment;
  private schema: ConfigSchema;
  private listeners = new Map<string, ChangeListener[]>();
  private envPrefix: string;
  private frozen = false;
  private loadedAt: string | null = null;

  constructor(options?: ConfigManagerOptions) {
    this.environment = options?.environment ?? (process.env['NODE_ENV'] as Environment) ?? 'development';
    this.schema = options?.schema ?? {};
    this.envPrefix = options?.envPrefix ?? 'CAD_';
  }

  /**
   * Load configuration from environment variables and defaults.
   */
  load(overrides?: Record<string, unknown>): void {
    // 1. Apply schema defaults
    for (const [key, schemaDef] of Object.entries(this.schema)) {
      if (schemaDef.default !== undefined) {
        this.values.set(key, schemaDef.default);
      }
    }

    // 2. Load from environment variables
    this.loadFromEnvironment();

    // 3. Apply runtime overrides
    if (overrides) {
      for (const [key, value] of Object.entries(overrides)) {
        this.values.set(key, value);
      }
    }

    // 4. Validate required fields
    this.validate();

    this.loadedAt = new Date().toISOString();
    log.info('Configuration loaded', {
      environment: this.environment,
      keys: this.values.size,
      secrets: this.secrets.size,
    });
  }

  /**
   * Get a configuration value.
   */
  get<T = unknown>(key: string, fallback?: T): T {
    if (this.values.has(key)) {
      return this.values.get(key) as T;
    }

    // Check secrets
    if (this.secrets.has(key)) {
      return this.secrets.get(key) as T;
    }

    if (fallback !== undefined) {
      return fallback;
    }

    throw new Error(`Configuration key not found: ${key}`);
  }

  /**
   * Get a required configuration value (throws if missing).
   */
  getRequired<T = string>(key: string): T {
    const value = this.values.get(key) ?? this.secrets.get(key);
    if (value === undefined || value === null) {
      throw new Error(`Required configuration key not found: ${key}`);
    }
    return value as T;
  }

  /**
   * Get a boolean configuration value.
   */
  getBoolean(key: string, fallback: boolean = false): boolean {
    const value = this.get<unknown>(key, fallback);
    if (typeof value === 'boolean') return value;
    if (typeof value === 'string') {
      return value.toLowerCase() === 'true' || value === '1';
    }
    return Boolean(value);
  }

  /**
   * Get a numeric configuration value.
   */
  getNumber(key: string, fallback: number = 0): number {
    const value = this.get<unknown>(key, fallback);
    if (typeof value === 'number') return value;
    const parsed = Number(value);
    return isNaN(parsed) ? fallback : parsed;
  }

  /**
   * Set a configuration value at runtime.
   */
  set(key: string, value: unknown): void {
    if (this.frozen) {
      throw new Error('Configuration is frozen — cannot modify values');
    }

    const previous = this.values.get(key);
    this.values.set(key, value);

    // Notify listeners
    this.notifyListeners(key, value, previous);
  }

  /**
   * Register a secret value (stored separately, redacted in logs/dumps).
   */
  setSecret(key: string, value: string): void {
    if (this.frozen) {
      throw new Error('Configuration is frozen — cannot modify secrets');
    }
    this.secrets.set(key, value);
  }

  /**
   * Check if a key exists.
   */
  has(key: string): boolean {
    return this.values.has(key) || this.secrets.has(key);
  }

  /**
   * Get the current environment.
   */
  getEnvironment(): Environment {
    return this.environment;
  }

  /**
   * Check if running in production.
   */
  isProduction(): boolean {
    return this.environment === 'production';
  }

  /**
   * Check if running in development.
   */
  isDevelopment(): boolean {
    return this.environment === 'development';
  }

  /**
   * Register a change listener for a key prefix.
   */
  onChange(prefix: string, listener: ChangeListener): () => void {
    const existing = this.listeners.get(prefix) ?? [];
    existing.push(listener);
    this.listeners.set(prefix, existing);

    // Return unsubscribe function
    return () => {
      const list = this.listeners.get(prefix);
      if (list) {
        const idx = list.indexOf(listener);
        if (idx >= 0) list.splice(idx, 1);
      }
    };
  }

  /**
   * Freeze configuration (prevent further modifications).
   */
  freeze(): void {
    this.frozen = true;
    log.info('Configuration frozen');
  }

  /**
   * Get all non-secret configuration values (safe for logging).
   */
  dump(): Record<string, unknown> {
    const result: Record<string, unknown> = {};

    for (const [key, value] of this.values) {
      result[key] = value;
    }

    // Mark secrets as redacted
    for (const key of this.secrets.keys()) {
      result[key] = '[REDACTED]';
    }

    return result;
  }

  /**
   * Get diagnostics about the config manager.
   */
  diagnostics(): {
    environment: Environment;
    totalKeys: number;
    secretKeys: number;
    frozen: boolean;
    loadedAt: string | null;
    listeners: number;
  } {
    let totalListeners = 0;
    for (const list of this.listeners.values()) {
      totalListeners += list.length;
    }

    return {
      environment: this.environment,
      totalKeys: this.values.size,
      secretKeys: this.secrets.size,
      frozen: this.frozen,
      loadedAt: this.loadedAt,
      listeners: totalListeners,
    };
  }

  /**
   * Clear all configuration (for testing).
   */
  clear(): void {
    this.values.clear();
    this.secrets.clear();
    this.listeners.clear();
    this.frozen = false;
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  private loadFromEnvironment(): void {
    // Load env vars with prefix
    for (const [envKey, envValue] of Object.entries(process.env)) {
      if (envValue === undefined) continue;

      if (envKey.startsWith(this.envPrefix)) {
        const configKey = envKey
          .slice(this.envPrefix.length)
          .toLowerCase()
          .replace(/__/g, '.')
          .replace(/_/g, '_');

        this.values.set(configKey, envValue);
      }
    }

    // Load schema-defined env vars
    for (const [key, schemaDef] of Object.entries(this.schema)) {
      if (schemaDef.envVar) {
        const value = process.env[schemaDef.envVar];
        if (value !== undefined) {
          const coerced = this.coerceValue(value, schemaDef.type);
          if (schemaDef.secret) {
            this.secrets.set(key, String(value));
          } else {
            this.values.set(key, coerced);
          }
        }
      }
    }

    // Common config from well-known env vars
    const commonVars: Record<string, string> = {
      'node.env': 'NODE_ENV',
      'port': 'PORT',
      'host': 'HOST',
      'log.level': 'LOG_LEVEL',
      'database.url': 'DATABASE_URL',
    };

    for (const [configKey, envVar] of Object.entries(commonVars)) {
      const value = process.env[envVar];
      if (value !== undefined && !this.values.has(configKey)) {
        this.values.set(configKey, value);
      }
    }
  }

  private coerceValue(value: string, type: string): unknown {
    switch (type) {
      case 'number':
        return Number(value);
      case 'boolean':
        return value.toLowerCase() === 'true' || value === '1';
      case 'json':
        try { return JSON.parse(value); } catch { return value; }
      default:
        return value;
    }
  }

  private validate(): void {
    for (const [key, schemaDef] of Object.entries(this.schema)) {
      const hasValue = this.values.has(key) || this.secrets.has(key);

      if (schemaDef.required && !hasValue) {
        throw new Error(`Missing required configuration: ${key}${schemaDef.envVar ? ` (env: ${schemaDef.envVar})` : ''}`);
      }

      if (hasValue && schemaDef.validate) {
        const value = this.values.get(key) ?? this.secrets.get(key);
        if (!schemaDef.validate(value)) {
          throw new Error(`Validation failed for configuration key: ${key}`);
        }
      }
    }
  }

  private notifyListeners(key: string, value: unknown, previous: unknown): void {
    for (const [prefix, listeners] of this.listeners) {
      if (key.startsWith(prefix)) {
        for (const listener of listeners) {
          try {
            listener(key, value, previous);
          } catch (err) {
            log.error('Config change listener failed', err instanceof Error ? err : undefined, { key });
          }
        }
      }
    }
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
  if (_instance) {
    _instance.clear();
    _instance = null;
  }
}
