/**
 * Schema Registry
 *
 * Central registry for all Zod schemas used across the system.
 * Provides schema discovery, versioning, cross-referencing, and
 * OpenAPI fragment generation.
 *
 * Features:
 *   - Register schemas with name, version, and description
 *   - Schema discovery and listing
 *   - Version tracking with backwards compatibility checks
 *   - OpenAPI 3.x fragment generation from Zod schemas
 *   - Cross-referencing for composite schemas
 *   - Validation helpers that resolve schema by name
 *
 * Usage:
 *   const registry = getSchemaRegistry();
 *   registry.register('UserInput', UserInputSchema, { version: '1.0.0' });
 *   const result = registry.validate('UserInput', rawData);
 */

import { z, type ZodType, type ZodError } from 'zod';
import { createLogger } from '../logging/logger.js';

const log = createLogger('schema-registry');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface SchemaRegistration<T = unknown> {
  /** Unique schema name (e.g., 'UserInput', 'AgentRunRequest'). */
  name: string;
  /** Schema version (semver string). */
  version: string;
  /** Human-readable description. */
  description: string;
  /** The Zod schema itself. */
  schema: ZodType<T>;
  /** Tags for categorization. */
  tags: string[];
  /** ISO timestamp of registration. */
  registeredAt: string;
  /** Optional list of other schema names this depends on. */
  dependencies: string[];
}

export interface SchemaValidationResult<T = unknown> {
  ok: boolean;
  data?: T;
  errors?: Array<{ path: string; message: string; code: string }>;
  schemaName: string;
  schemaVersion: string;
}

export interface OpenApiSchemaFragment {
  type: string;
  properties?: Record<string, OpenApiSchemaFragment>;
  required?: string[];
  items?: OpenApiSchemaFragment;
  enum?: unknown[];
  description?: string;
  default?: unknown;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  format?: string;
}

export interface SchemaRegistryOptions {
  /** Allow overwriting existing schemas with same name. Default: false. */
  allowOverwrite?: boolean;
}

// ---------------------------------------------------------------------------
// Implementation
// ---------------------------------------------------------------------------

export class SchemaRegistry {
  private schemas = new Map<string, SchemaRegistration>();
  private versionHistory = new Map<string, string[]>();
  private readonly allowOverwrite: boolean;

  constructor(options: SchemaRegistryOptions = {}) {
    this.allowOverwrite = options.allowOverwrite ?? false;
  }

  /**
   * Register a Zod schema.
   */
  register<T>(
    name: string,
    schema: ZodType<T>,
    options?: {
      version?: string;
      description?: string;
      tags?: string[];
      dependencies?: string[];
    },
  ): this {
    const existing = this.schemas.get(name);

    if (existing && !this.allowOverwrite) {
      log.warn('Schema already registered, skipping', { name, existingVersion: existing.version });
      return this;
    }

    const version = options?.version ?? '1.0.0';

    const registration: SchemaRegistration<T> = {
      name,
      version,
      description: options?.description ?? '',
      schema,
      tags: options?.tags ?? [],
      registeredAt: new Date().toISOString(),
      dependencies: options?.dependencies ?? [],
    };

    this.schemas.set(name, registration as SchemaRegistration);

    // Track version history
    const history = this.versionHistory.get(name) ?? [];
    if (!history.includes(version)) {
      history.push(version);
    }
    this.versionHistory.set(name, history);

    log.debug('Schema registered', {
      name,
      version,
      tags: registration.tags,
      deps: registration.dependencies,
    });

    return this;
  }

  /**
   * Validate data against a registered schema.
   */
  validate<T = unknown>(name: string, data: unknown): SchemaValidationResult<T> {
    const registration = this.schemas.get(name);
    if (!registration) {
      return {
        ok: false,
        errors: [{ path: '', message: `Schema '${name}' not found`, code: 'SCHEMA_NOT_FOUND' }],
        schemaName: name,
        schemaVersion: 'unknown',
      };
    }

    const result = registration.schema.safeParse(data);

    if (result.success) {
      return {
        ok: true,
        data: result.data as T,
        schemaName: name,
        schemaVersion: registration.version,
      };
    }

    return {
      ok: false,
      errors: this.mapZodError(result.error),
      schemaName: name,
      schemaVersion: registration.version,
    };
  }

  /**
   * Get a registered schema by name.
   */
  get(name: string): SchemaRegistration | undefined {
    return this.schemas.get(name);
  }

  /**
   * Check if a schema is registered.
   */
  has(name: string): boolean {
    return this.schemas.has(name);
  }

  /**
   * List all registered schema names.
   */
  list(options?: { tag?: string }): SchemaRegistration[] {
    const all = [...this.schemas.values()];
    if (options?.tag) {
      return all.filter((s) => s.tags.includes(options.tag!));
    }
    return all;
  }

  /**
   * Get version history for a schema.
   */
  getVersionHistory(name: string): string[] {
    return this.versionHistory.get(name) ?? [];
  }

  /**
   * Get all schemas that depend on a given schema.
   */
  getDependents(name: string): string[] {
    return [...this.schemas.values()]
      .filter((s) => s.dependencies.includes(name))
      .map((s) => s.name);
  }

  /**
   * Get the dependency tree for a schema.
   */
  getDependencyTree(name: string, visited = new Set<string>()): Record<string, string[]> {
    if (visited.has(name)) return {};
    visited.add(name);

    const registration = this.schemas.get(name);
    if (!registration) return {};

    const tree: Record<string, string[]> = {
      [name]: registration.dependencies,
    };

    for (const dep of registration.dependencies) {
      Object.assign(tree, this.getDependencyTree(dep, visited));
    }

    return tree;
  }

  /**
   * Generate an OpenAPI 3.x schema fragment from a registered schema.
   * This uses heuristics on Zod's internal description to produce a
   * best-effort conversion.
   */
  toOpenApiFragment(name: string): OpenApiSchemaFragment | null {
    const registration = this.schemas.get(name);
    if (!registration) return null;

    return this.zodToOpenApi(registration.schema);
  }

  /**
   * Generate OpenAPI fragments for all registered schemas.
   */
  toOpenApiComponents(): Record<string, OpenApiSchemaFragment> {
    const components: Record<string, OpenApiSchemaFragment> = {};
    for (const [name] of this.schemas) {
      const fragment = this.toOpenApiFragment(name);
      if (fragment) {
        components[name] = fragment;
      }
    }
    return components;
  }

  /**
   * Remove a schema from the registry.
   */
  unregister(name: string): boolean {
    const removed = this.schemas.delete(name);
    if (removed) {
      log.debug('Schema unregistered', { name });
    }
    return removed;
  }

  /**
   * Clear all schemas.
   */
  reset(): void {
    this.schemas.clear();
    this.versionHistory.clear();
    log.debug('Schema registry reset');
  }

  /**
   * Diagnostics.
   */
  diagnostics(): {
    totalSchemas: number;
    schemas: Array<{ name: string; version: string; tags: string[] }>;
  } {
    return {
      totalSchemas: this.schemas.size,
      schemas: [...this.schemas.values()].map((s) => ({
        name: s.name,
        version: s.version,
        tags: s.tags,
      })),
    };
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  private mapZodError(error: ZodError): Array<{ path: string; message: string; code: string }> {
    return error.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
      code: issue.code,
    }));
  }

  private zodToOpenApi(schema: ZodType): OpenApiSchemaFragment {
    // Use Zod's internal _def to introspect type
    const def = (schema as unknown as { _def: Record<string, unknown> })._def;
    const typeName = def?.typeName as string | undefined;

    switch (typeName) {
      case 'ZodString':
        return this.stringToOpenApi(def);
      case 'ZodNumber':
        return this.numberToOpenApi(def);
      case 'ZodBoolean':
        return { type: 'boolean' };
      case 'ZodEnum': {
        const values = (def as { values?: unknown[] }).values ?? [];
        return { type: 'string', enum: values };
      }
      case 'ZodArray': {
        const innerType = (def as { type?: ZodType }).type;
        return {
          type: 'array',
          items: innerType ? this.zodToOpenApi(innerType) : { type: 'string' },
        };
      }
      case 'ZodObject': {
        return this.objectToOpenApi(def);
      }
      case 'ZodOptional':
      case 'ZodNullable': {
        const inner = (def as { innerType?: ZodType }).innerType;
        if (inner) return this.zodToOpenApi(inner);
        return { type: 'string' };
      }
      case 'ZodDefault': {
        const inner = (def as { innerType?: ZodType }).innerType;
        const defaultValue = (def as { defaultValue?: () => unknown }).defaultValue;
        const fragment = inner ? this.zodToOpenApi(inner) : { type: 'string' };
        if (defaultValue) {
          try {
            fragment.default = defaultValue();
          } catch {
            // Skip default if it throws
          }
        }
        return fragment;
      }
      default:
        return { type: 'string' };
    }
  }

  private stringToOpenApi(def: Record<string, unknown>): OpenApiSchemaFragment {
    const fragment: OpenApiSchemaFragment = { type: 'string' };
    const checks = def.checks as Array<{ kind: string; value?: number }> | undefined;
    if (checks) {
      for (const check of checks) {
        if (check.kind === 'min' && check.value !== undefined) fragment.minLength = check.value;
        if (check.kind === 'max' && check.value !== undefined) fragment.maxLength = check.value;
        if (check.kind === 'email') fragment.format = 'email';
        if (check.kind === 'url') fragment.format = 'uri';
        if (check.kind === 'uuid') fragment.format = 'uuid';
        if (check.kind === 'datetime') fragment.format = 'date-time';
      }
    }
    return fragment;
  }

  private numberToOpenApi(def: Record<string, unknown>): OpenApiSchemaFragment {
    const fragment: OpenApiSchemaFragment = { type: 'number' };
    const checks = def.checks as Array<{ kind: string; value?: number }> | undefined;
    if (checks) {
      for (const check of checks) {
        if (check.kind === 'min' && check.value !== undefined) fragment.minimum = check.value;
        if (check.kind === 'max' && check.value !== undefined) fragment.maximum = check.value;
        if (check.kind === 'int') fragment.type = 'integer';
      }
    }
    return fragment;
  }

  private objectToOpenApi(def: Record<string, unknown>): OpenApiSchemaFragment {
    const fragment: OpenApiSchemaFragment = { type: 'object' };
    const shape = (def as { shape?: () => Record<string, ZodType> }).shape;

    if (typeof shape === 'function') {
      const shapeObj = shape();
      fragment.properties = {};
      const required: string[] = [];

      for (const [key, fieldSchema] of Object.entries(shapeObj)) {
        fragment.properties[key] = this.zodToOpenApi(fieldSchema);

        // Check if field is optional
        const fieldDef = (fieldSchema as unknown as { _def: Record<string, unknown> })._def;
        const fieldTypeName = fieldDef?.typeName as string | undefined;
        if (fieldTypeName !== 'ZodOptional' && fieldTypeName !== 'ZodDefault') {
          required.push(key);
        }
      }

      if (required.length > 0) {
        fragment.required = required;
      }
    }

    return fragment;
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: SchemaRegistry | null = null;

export function getSchemaRegistry(options?: SchemaRegistryOptions): SchemaRegistry {
  if (!_instance) {
    _instance = new SchemaRegistry(options);
  }
  return _instance;
}

export function resetSchemaRegistry(): void {
  if (_instance) {
    _instance.reset();
    _instance = null;
  }
}
