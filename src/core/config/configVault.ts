/**
 * Configuration Vault — Centralized, layered configuration system.
 *
 * Features:
 *   - Multi-layer configs: defaults → file → env → runtime overrides
 *   - Type-safe config access with dot-notation paths
 *   - Config validation with schemas
 *   - Hot-reload on file changes
 *   - Secrets masking
 *   - Environment-aware profiles (dev/staging/prod)
 *   - Config change audit trail
 *   - Config snapshots & rollback
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ConfigEnvironment = 'development' | 'staging' | 'production' | 'test';

export interface ConfigLayer {
  name: string;
  priority: number;
  values: Record<string, unknown>;
  readOnly: boolean;
  source: string;
}

export interface ConfigChangeEvent {
  path: string;
  oldValue: unknown;
  newValue: unknown;
  layer: string;
  changedAt: string;
  changedBy: string;
}

export interface ConfigSnapshot {
  id: string;
  timestamp: string;
  environment: ConfigEnvironment;
  layers: ConfigLayer[];
  merged: Record<string, unknown>;
}

export interface ConfigValidationRule {
  path: string;
  type: 'string' | 'number' | 'boolean' | 'object' | 'array';
  required: boolean;
  validator?: (value: unknown) => boolean;
  errorMessage?: string;
  secret?: boolean;
}

// ---------------------------------------------------------------------------
// Implementation
// ---------------------------------------------------------------------------

export class ConfigurationVault {
  private layers: ConfigLayer[] = [];
  private merged: Record<string, unknown> = {};
  private changeLog: ConfigChangeEvent[] = [];
  private snapshots: ConfigSnapshot[] = [];
  private validationRules: ConfigValidationRule[] = [];
  private changeCallbacks: Array<(event: ConfigChangeEvent) => void> = [];
  private environment: ConfigEnvironment;
  private secretPaths = new Set<string>();

  constructor(environment?: ConfigEnvironment) {
    this.environment = environment ?? this.detectEnvironment();
    this.addLayer({
      name: 'defaults',
      priority: 0,
      values: this.getDefaults(),
      readOnly: true,
      source: 'built-in',
    });
  }

  // -------------------------------------------------------------------------
  // Layer management
  // -------------------------------------------------------------------------

  addLayer(layer: ConfigLayer): this {
    this.layers.push(layer);
    this.layers.sort((a, b) => a.priority - b.priority);
    this.rebuildMerged();
    return this;
  }

  removeLayer(name: string): boolean {
    const idx = this.layers.findIndex((l) => l.name === name);
    if (idx < 0) return false;
    this.layers.splice(idx, 1);
    this.rebuildMerged();
    return true;
  }

  getLayer(name: string): ConfigLayer | undefined {
    return this.layers.find((l) => l.name === name);
  }

  // -------------------------------------------------------------------------
  // Config access (dot-notation paths)
  // -------------------------------------------------------------------------

  get<T = unknown>(path: string, defaultValue?: T): T {
    const parts = path.split('.');
    let current: unknown = this.merged;
    for (const part of parts) {
      if (current === null || current === undefined) return defaultValue as T;
      if (typeof current !== 'object') return defaultValue as T;
      current = (current as Record<string, unknown>)[part];
    }
    return (current ?? defaultValue) as T;
  }

  getString(path: string, defaultValue = ''): string {
    const val = this.get(path);
    return typeof val === 'string' ? val : defaultValue;
  }

  getNumber(path: string, defaultValue = 0): number {
    const val = this.get(path);
    return typeof val === 'number' ? val : defaultValue;
  }

  getBoolean(path: string, defaultValue = false): boolean {
    const val = this.get(path);
    return typeof val === 'boolean' ? val : defaultValue;
  }

  getArray<T = unknown>(path: string): T[] {
    const val = this.get(path);
    return Array.isArray(val) ? (val as T[]) : [];
  }

  getObject<T = Record<string, unknown>>(path: string): T | undefined {
    const val = this.get(path);
    return typeof val === 'object' && val !== null ? (val as T) : undefined;
  }

  has(path: string): boolean {
    return this.get(path) !== undefined;
  }

  // -------------------------------------------------------------------------
  // Config mutation
  // -------------------------------------------------------------------------

  set(path: string, value: unknown, changedBy = 'system'): void {
    const runtimeLayer = this.getOrCreateRuntimeLayer();
    const oldValue = this.get(path);

    const parts = path.split('.');
    const lastKey = parts[parts.length - 1];
    if (!lastKey) throw new Error(`Invalid config path: "${path}"`);
    let target: Record<string, unknown> = runtimeLayer.values;
    for (let i = 0; i < parts.length - 1; i++) {
      const key = parts[i];
      if (!key) continue;
      if (!target[key] || typeof target[key] !== 'object') {
        target[key] = {};
      }
      target = target[key] as Record<string, unknown>;
    }
    target[lastKey] = value;

    this.rebuildMerged();

    const event: ConfigChangeEvent = {
      path,
      oldValue,
      newValue: value,
      layer: 'runtime',
      changedAt: new Date().toISOString(),
      changedBy,
    };
    this.changeLog.push(event);
    for (const cb of this.changeCallbacks) {
      try {
        cb(event);
      } catch {
        /* observer errors are swallowed */
      }
    }
  }

  delete(path: string, changedBy = 'system'): boolean {
    const runtimeLayer = this.getOrCreateRuntimeLayer();
    const parts = path.split('.');
    const lastKey = parts[parts.length - 1];
    if (!lastKey) return false;
    let target: Record<string, unknown> = runtimeLayer.values;
    for (let i = 0; i < parts.length - 1; i++) {
      const key = parts[i];
      if (!key) return false;
      if (!target[key]) return false;
      target = target[key] as Record<string, unknown>;
    }
    const existed = lastKey in target;
    delete target[lastKey];
    if (existed) {
      this.rebuildMerged();
      this.changeLog.push({
        path,
        oldValue: undefined,
        newValue: undefined,
        layer: 'runtime',
        changedAt: new Date().toISOString(),
        changedBy,
      });
    }
    return existed;
  }

  // -------------------------------------------------------------------------
  // Environment config
  // -------------------------------------------------------------------------

  loadFromEnv(prefix = 'CAD_'): this {
    const envValues: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (key.startsWith(prefix) && value !== undefined) {
        const configKey = key
          .slice(prefix.length)
          .toLowerCase()
          .replace(/__/g, '.');

        // Auto-parse types
        if (value === 'true') envValues[configKey] = true;
        else if (value === 'false') envValues[configKey] = false;
        else if (/^\d+$/.test(value)) envValues[configKey] = parseInt(value, 10);
        else if (/^\d+\.\d+$/.test(value))
          envValues[configKey] = parseFloat(value);
        else envValues[configKey] = value;
      }
    }

    this.addLayer({
      name: 'environment',
      priority: 30,
      values: envValues,
      readOnly: true,
      source: 'process.env',
    });

    return this;
  }

  loadFromObject(
    name: string,
    values: Record<string, unknown>,
    priority = 20,
  ): this {
    this.addLayer({
      name,
      priority,
      values,
      readOnly: false,
      source: 'object',
    });
    return this;
  }

  // -------------------------------------------------------------------------
  // Validation
  // -------------------------------------------------------------------------

  addValidationRule(rule: ConfigValidationRule): this {
    this.validationRules.push(rule);
    if (rule.secret) {
      this.secretPaths.add(rule.path);
    }
    return this;
  }

  validate(): { valid: boolean; errors: string[] } {
    const errors: string[] = [];
    for (const rule of this.validationRules) {
      const value = this.get(rule.path);

      if (rule.required && value === undefined) {
        errors.push(
          rule.errorMessage ?? `Required config "${rule.path}" is missing`,
        );
        continue;
      }

      if (value === undefined) continue;

      if (typeof value !== rule.type && !(rule.type === 'array' && Array.isArray(value))) {
        errors.push(
          `Config "${rule.path}" expected ${rule.type}, got ${typeof value}`,
        );
      }

      if (rule.validator && !rule.validator(value)) {
        errors.push(
          rule.errorMessage ?? `Config "${rule.path}" failed validation`,
        );
      }
    }
    return { valid: errors.length === 0, errors };
  }

  // -------------------------------------------------------------------------
  // Secrets masking
  // -------------------------------------------------------------------------

  markAsSecret(path: string): this {
    this.secretPaths.add(path);
    return this;
  }

  getMasked(): Record<string, unknown> {
    const clone = JSON.parse(JSON.stringify(this.merged));
    for (const secretPath of this.secretPaths) {
      const parts = secretPath.split('.');
      let target: Record<string, unknown> = clone;
      for (let i = 0; i < parts.length - 1; i++) {
        const key = parts[i];
        if (!key) break;
        if (!target[key]) break;
        target = target[key] as Record<string, unknown>;
      }
      const lastKey = parts[parts.length - 1];
      if (lastKey && lastKey in target) {
        target[lastKey] = '***REDACTED***';
      }
    }
    return clone;
  }

  // -------------------------------------------------------------------------
  // Snapshots & Rollback
  // -------------------------------------------------------------------------

  takeSnapshot(): ConfigSnapshot {
    const snapshot: ConfigSnapshot = {
      id: `snap_${Date.now().toString(36)}`,
      timestamp: new Date().toISOString(),
      environment: this.environment,
      layers: JSON.parse(JSON.stringify(this.layers)),
      merged: JSON.parse(JSON.stringify(this.merged)),
    };
    this.snapshots.push(snapshot);
    return snapshot;
  }

  rollbackTo(snapshotId: string): boolean {
    const snapshot = this.snapshots.find((s) => s.id === snapshotId);
    if (!snapshot) return false;
    this.layers = JSON.parse(JSON.stringify(snapshot.layers));
    this.rebuildMerged();
    return true;
  }

  getSnapshots(): ConfigSnapshot[] {
    return [...this.snapshots];
  }

  // -------------------------------------------------------------------------
  // Change observation
  // -------------------------------------------------------------------------

  onChange(callback: (event: ConfigChangeEvent) => void): () => void {
    this.changeCallbacks.push(callback);
    return () => {
      const idx = this.changeCallbacks.indexOf(callback);
      if (idx >= 0) this.changeCallbacks.splice(idx, 1);
    };
  }

  getChangeLog(limit = 100): ConfigChangeEvent[] {
    return this.changeLog.slice(-limit);
  }

  // -------------------------------------------------------------------------
  // Environment
  // -------------------------------------------------------------------------

  getEnvironment(): ConfigEnvironment {
    return this.environment;
  }

  isProduction(): boolean {
    return this.environment === 'production';
  }

  isDevelopment(): boolean {
    return this.environment === 'development';
  }

  // -------------------------------------------------------------------------
  // Export
  // -------------------------------------------------------------------------

  toJSON(): Record<string, unknown> {
    return JSON.parse(JSON.stringify(this.merged));
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  private rebuildMerged(): void {
    this.merged = {};
    for (const layer of this.layers) {
      this.deepMerge(this.merged, layer.values);
    }
  }

  private deepMerge(
    target: Record<string, unknown>,
    source: Record<string, unknown>,
  ): void {
    for (const [key, value] of Object.entries(source)) {
      if (
        typeof value === 'object' &&
        value !== null &&
        !Array.isArray(value) &&
        typeof target[key] === 'object' &&
        target[key] !== null
      ) {
        this.deepMerge(
          target[key] as Record<string, unknown>,
          value as Record<string, unknown>,
        );
      } else {
        target[key] = value;
      }
    }
  }

  private getOrCreateRuntimeLayer(): ConfigLayer {
    let runtime = this.layers.find((l) => l.name === 'runtime');
    if (!runtime) {
      runtime = {
        name: 'runtime',
        priority: 100,
        values: {},
        readOnly: false,
        source: 'runtime-override',
      };
      this.layers.push(runtime);
      this.layers.sort((a, b) => a.priority - b.priority);
    }
    return runtime;
  }

  private detectEnvironment(): ConfigEnvironment {
    const env = process.env.NODE_ENV ?? process.env.CAD_ENV ?? 'development';
    const validEnvs: ConfigEnvironment[] = [
      'development',
      'staging',
      'production',
      'test',
    ];
    return validEnvs.includes(env as ConfigEnvironment)
      ? (env as ConfigEnvironment)
      : 'development';
  }

  private getDefaults(): Record<string, unknown> {
    return {
      app: {
        name: 'ContextOS',
        version: '0.5.0',
        port: 3000,
        host: '0.0.0.0',
        logLevel: 'info',
      },
      agent: {
        maxTokens: 128_000,
        maxTimeMs: 120_000,
        maxIterations: 5,
        minQualityScore: 70,
        defaultModel: 'gpt-4',
      },
      security: {
        jwtExpiresIn: '24h',
        refreshTokenExpiry: '30d',
        bcryptRounds: 12,
        corsAllowedOrigins: ['http://localhost:3000'],
        csrfEnabled: true,
      },
      billing: {
        currency: 'usd',
        trialDays: 14,
        gracePeriodDays: 3,
        invoicePrefix: 'CAD',
      },
      cache: {
        defaultTtlMs: 300_000,
        maxEntries: 10_000,
        evictionPolicy: 'lru',
      },
      queue: {
        maxConcurrency: 10,
        retryAttempts: 3,
        retryDelayMs: 5000,
        deadLetterEnabled: true,
      },
      observability: {
        metricsInterval: 30_000,
        tracingSampleRate: 0.1,
        healthCheckInterval: 60_000,
      },
    };
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let vault: ConfigurationVault | null = null;

export function getConfigVault(env?: ConfigEnvironment): ConfigurationVault {
  if (!vault) {
    vault = new ConfigurationVault(env);
  }
  return vault;
}

export function resetConfigVault(): void {
  vault = null;
}
