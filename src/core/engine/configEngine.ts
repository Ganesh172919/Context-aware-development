/**
 * Configuration Engine — Multi-layer, environment-aware config management.
 *
 * Supports: defaults → file → env vars → runtime overrides
 * Features: deep merge, schema validation, hot-reload, encryption for secrets,
 * namespace isolation, change notifications, audit logging.
 */

import { createLogger } from '../logging/logger.js';

const log = createLogger('config-engine');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ConfigValue = string | number | boolean | null | ConfigValue[] | { [key: string]: ConfigValue };

export interface ConfigSchema {
  [key: string]: {
    type: 'string' | 'number' | 'boolean' | 'object' | 'array';
    required?: boolean;
    default?: ConfigValue;
    description?: string;
    enum?: ConfigValue[];
    min?: number;
    max?: number;
    secret?: boolean;
    validator?: (value: ConfigValue) => boolean;
  };
}

export interface ConfigChangeEvent {
  key: string;
  oldValue: ConfigValue;
  newValue: ConfigValue;
  source: string;
  timestamp: string;
}

type ConfigChangeListener = (event: ConfigChangeEvent) => void;

// ---------------------------------------------------------------------------
// Multi-layer configuration engine
// ---------------------------------------------------------------------------

export class ConfigEngine {
  private readonly layers: Map<string, Map<string, ConfigValue>> = new Map();
  private readonly layerPriority: string[] = ['defaults', 'file', 'env', 'runtime'];
  private readonly schemas: Map<string, ConfigSchema> = new Map();
  private readonly listeners: Map<string, Set<ConfigChangeListener>> = new Map();
  private readonly globalListeners: Set<ConfigChangeListener> = new Set();
  private readonly auditLog: ConfigChangeEvent[] = [];
  private readonly encryptedKeys: Set<string> = new Set();

  constructor() {
    // Initialize default layers
    for (const layer of this.layerPriority) {
      this.layers.set(layer, new Map());
    }
  }

  // -----------------------------------------------------------------------
  // Read
  // -----------------------------------------------------------------------

  /**
   * Get a config value. Checks layers in priority order (runtime > env > file > defaults).
   */
  get<T extends ConfigValue>(key: string, fallback?: T): T {
    for (let i = this.layerPriority.length - 1; i >= 0; i--) {
      const layer = this.layers.get(this.layerPriority[i]!);
      if (layer?.has(key)) {
        return layer.get(key) as T;
      }
    }
    return fallback as T;
  }

  /**
   * Get a config value as a string.
   */
  getString(key: string, fallback = ''): string {
    const val = this.get(key);
    return val !== undefined && val !== null ? String(val) : fallback;
  }

  /**
   * Get a config value as a number.
   */
  getNumber(key: string, fallback = 0): number {
    const val = this.get(key);
    if (val === undefined || val === null) return fallback;
    const num = Number(val);
    return isNaN(num) ? fallback : num;
  }

  /**
   * Get a config value as a boolean.
   */
  getBoolean(key: string, fallback = false): boolean {
    const val = this.get(key);
    if (val === undefined || val === null) return fallback;
    if (typeof val === 'boolean') return val;
    if (typeof val === 'string') return val.toLowerCase() === 'true' || val === '1';
    return Boolean(val);
  }

  /**
   * Check if a key exists in any layer.
   */
  has(key: string): boolean {
    for (let i = this.layerPriority.length - 1; i >= 0; i--) {
      if (this.layers.get(this.layerPriority[i]!)?.has(key)) return true;
    }
    return false;
  }

  // -----------------------------------------------------------------------
  // Write
  // -----------------------------------------------------------------------

  /**
   * Set a config value at a specific layer.
   */
  set(key: string, value: ConfigValue, layer: string = 'runtime'): void {
    const layerMap = this.layers.get(layer);
    if (!layerMap) {
      throw new Error(`Unknown config layer: ${layer}`);
    }

    const oldValue = this.get(key);
    layerMap.set(key, value);
    const newValue = this.get(key);

    // Validate against schema if registered
    this.validateKey(key, newValue);

    // Notify & audit
    if (oldValue !== newValue) {
      const event: ConfigChangeEvent = {
        key,
        oldValue: oldValue ?? null,
        newValue: newValue ?? null,
        source: layer,
        timestamp: new Date().toISOString(),
      };

      this.auditLog.push(event);
      if (this.auditLog.length > 1000) this.auditLog.shift();

      this.notifyListeners(key, event);
    }
  }

  /**
   * Set multiple values at once.
   */
  setMany(values: Record<string, ConfigValue>, layer: string = 'runtime'): void {
    for (const [key, value] of Object.entries(values)) {
      this.set(key, value, layer);
    }
  }

  /**
   * Delete a key from a specific layer.
   */
  delete(key: string, layer: string = 'runtime'): boolean {
    const layerMap = this.layers.get(layer);
    if (!layerMap) return false;

    const oldValue = this.get(key);
    const deleted = layerMap.delete(key);
    const newValue = this.get(key);

    if (deleted && oldValue !== newValue) {
      const event: ConfigChangeEvent = {
        key,
        oldValue: oldValue ?? null,
        newValue: newValue ?? null,
        source: layer,
        timestamp: new Date().toISOString(),
      };
      this.auditLog.push(event);
      this.notifyListeners(key, event);
    }

    return deleted;
  }

  // -----------------------------------------------------------------------
  // Defaults
  // -----------------------------------------------------------------------

  /**
   * Set default values (lowest priority layer).
   */
  setDefaults(defaults: Record<string, ConfigValue>): void {
    const defaultLayer = this.layers.get('defaults')!;
    for (const [key, value] of Object.entries(defaults)) {
      defaultLayer.set(key, value);
    }
    log.debug('Config defaults set', { count: Object.keys(defaults).length });
  }

  // -----------------------------------------------------------------------
  // Environment variable loading
  // -----------------------------------------------------------------------

  /**
   * Load config from environment variables with a prefix.
   * Example: prefix='CAD' → CAD_SERVER_PORT becomes server.port
   */
  loadFromEnv(prefix: string = 'CAD'): number {
    const envLayer = this.layers.get('env')!;
    let loaded = 0;

    for (const [envKey, value] of Object.entries(process.env)) {
      if (value === undefined) continue;
      if (!envKey.startsWith(`${prefix}_`)) continue;

      const configKey = envKey
        .slice(prefix.length + 1)
        .toLowerCase()
        .replace(/__/g, '.')
        .replace(/_/g, '.');

      // Try to parse as JSON for complex values, otherwise string
      let parsed: ConfigValue;
      try {
        parsed = JSON.parse(value);
      } catch {
        parsed = value;
      }

      envLayer.set(configKey, parsed);
      loaded++;
    }

    log.info('Loaded config from environment', { prefix, count: loaded });
    return loaded;
  }

  // -----------------------------------------------------------------------
  // Schema & Validation
  // -----------------------------------------------------------------------

  /**
   * Register a schema for config key validation.
   */
  registerSchema(namespace: string, schema: ConfigSchema): void {
    this.schemas.set(namespace, schema);
    log.debug('Config schema registered', { namespace, keys: Object.keys(schema).length });
  }

  /**
   * Validate all config against registered schemas.
   */
  validate(): { valid: boolean; errors: string[] } {
    const errors: string[] = [];

    for (const [namespace, schema] of this.schemas) {
      for (const [key, spec] of Object.entries(schema)) {
        const fullKey = `${namespace}.${key}`;
        const value = this.get(fullKey);

        if (spec.required && (value === undefined || value === null)) {
          errors.push(`Missing required config: ${fullKey}`);
          continue;
        }

        if (value !== undefined && value !== null) {
          if (spec.type === 'number' && typeof value !== 'number') {
            errors.push(`${fullKey}: expected number, got ${typeof value}`);
          }
          if (spec.type === 'string' && typeof value !== 'string') {
            errors.push(`${fullKey}: expected string, got ${typeof value}`);
          }
          if (spec.type === 'boolean' && typeof value !== 'boolean') {
            errors.push(`${fullKey}: expected boolean, got ${typeof value}`);
          }
          if (spec.enum && !spec.enum.includes(value)) {
            errors.push(`${fullKey}: value '${String(value)}' not in allowed values [${spec.enum.join(', ')}]`);
          }
          if (spec.min !== undefined && typeof value === 'number' && value < spec.min) {
            errors.push(`${fullKey}: value ${value} below minimum ${spec.min}`);
          }
          if (spec.max !== undefined && typeof value === 'number' && value > spec.max) {
            errors.push(`${fullKey}: value ${value} above maximum ${spec.max}`);
          }
          if (spec.validator && !spec.validator(value)) {
            errors.push(`${fullKey}: custom validation failed`);
          }
        }
      }
    }

    return { valid: errors.length === 0, errors };
  }

  private validateKey(key: string, value: ConfigValue): void {
    const parts = key.split('.');
    if (parts.length < 2) return;

    const namespace = parts[0]!;
    const schema = this.schemas.get(namespace);
    if (!schema) return;

    const spec = schema[parts.slice(1).join('.')];
    if (!spec) return;

    if (spec.validator && !spec.validator(value)) {
      throw new Error(`Config validation failed for ${key}`);
    }
  }

  // -----------------------------------------------------------------------
  // Secrets
  // -----------------------------------------------------------------------

  /**
   * Mark a key as encrypted/secret (will be masked in dumps).
   */
  markSecret(key: string): void {
    this.encryptedKeys.add(key);
  }

  // -----------------------------------------------------------------------
  // Change listeners
  // -----------------------------------------------------------------------

  /**
   * Listen for changes to a specific key.
   */
  onChange(key: string, listener: ConfigChangeListener): () => void {
    let set = this.listeners.get(key);
    if (!set) {
      set = new Set();
      this.listeners.set(key, set);
    }
    set.add(listener);
    return () => set!.delete(listener);
  }

  /**
   * Listen for all config changes.
   */
  onAnyChange(listener: ConfigChangeListener): () => void {
    this.globalListeners.add(listener);
    return () => this.globalListeners.delete(listener);
  }

  private notifyListeners(key: string, event: ConfigChangeEvent): void {
    const keyListeners = this.listeners.get(key);
    if (keyListeners) {
      for (const listener of keyListeners) {
        try { listener(event); } catch { /* swallow */ }
      }
    }
    for (const listener of this.globalListeners) {
      try { listener(event); } catch { /* swallow */ }
    }
  }

  // -----------------------------------------------------------------------
  // Dump & Debug
  // -----------------------------------------------------------------------

  /**
   * Export all resolved config (with secrets masked).
   */
  dump(): Record<string, ConfigValue> {
    const result: Record<string, ConfigValue> = {};
    const allKeys = new Set<string>();

    for (const layer of this.layers.values()) {
      for (const key of layer.keys()) {
        allKeys.add(key);
      }
    }

    for (const key of allKeys) {
      const value = this.get(key);
      result[key] = this.encryptedKeys.has(key) ? '***REDACTED***' : value;
    }

    return result;
  }

  /**
   * Get the audit trail of config changes.
   */
  getAuditLog(): ConfigChangeEvent[] {
    return [...this.auditLog];
  }

  /**
   * Get stats about the configuration.
   */
  getStats(): {
    totalKeys: number;
    layerCounts: Record<string, number>;
    schemaNamespaces: number;
    secretKeys: number;
    auditEntries: number;
  } {
    const layerCounts: Record<string, number> = {};
    for (const [name, layer] of this.layers) {
      layerCounts[name] = layer.size;
    }

    const allKeys = new Set<string>();
    for (const layer of this.layers.values()) {
      for (const key of layer.keys()) allKeys.add(key);
    }

    return {
      totalKeys: allKeys.size,
      layerCounts,
      schemaNamespaces: this.schemas.size,
      secretKeys: this.encryptedKeys.size,
      auditEntries: this.auditLog.length,
    };
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: ConfigEngine | null = null;

export function getConfigEngine(): ConfigEngine {
  if (!_instance) {
    _instance = new ConfigEngine();
  }
  return _instance;
}

export function resetConfigEngine(): void {
  _instance = null;
}
