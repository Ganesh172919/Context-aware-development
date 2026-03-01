/**
 * API Versioning Manager — Enterprise-grade API version lifecycle management.
 *
 * Features:
 *   - Semantic versioning with deprecation workflows
 *   - Header-based, path-based, and query-based version resolution
 *   - Version compatibility matrix
 *   - Automatic migration between API versions
 *   - Sunset scheduling with client notifications
 *   - Version usage analytics
 *   - Breaking change detection
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type VersionStrategy = 'header' | 'path' | 'query' | 'accept';

export type VersionStatus = 'alpha' | 'beta' | 'stable' | 'deprecated' | 'sunset';

export interface ApiVersion {
  readonly version: string;
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly status: VersionStatus;
  readonly releasedAt: string;
  readonly deprecatedAt?: string;
  readonly sunsetAt?: string;
  readonly changelog: string[];
  readonly breakingChanges: BreakingChange[];
  readonly supportedUntil?: string;
}

export interface BreakingChange {
  readonly field: string;
  readonly description: string;
  readonly migrationGuide: string;
  readonly affectedEndpoints: string[];
}

export interface VersionResolution {
  readonly requestedVersion: string | null;
  readonly resolvedVersion: string;
  readonly strategy: VersionStrategy;
  readonly isDefault: boolean;
  readonly isDeprecated: boolean;
  readonly sunsetDate?: string;
  readonly warnings: string[];
}

export interface VersionMigration {
  readonly fromVersion: string;
  readonly toVersion: string;
  readonly transformRequest: (body: unknown) => unknown;
  readonly transformResponse: (body: unknown) => unknown;
  readonly fieldMappings: Record<string, string>;
}

export interface VersionUsageRecord {
  version: string;
  requestCount: number;
  uniqueClients: Set<string>;
  lastUsedAt: string;
  errorRate: number;
  errors: number;
  totalRequests: number;
}

export interface VersionManagerConfig {
  defaultVersion: string;
  strategy: VersionStrategy;
  headerName?: string;
  queryParam?: string;
  strictMode?: boolean;
  autoMigrate?: boolean;
}

// ---------------------------------------------------------------------------
// API Version Manager
// ---------------------------------------------------------------------------

export class ApiVersionManager {
  private readonly versions: Map<string, ApiVersion> = new Map();
  private readonly migrations: Map<string, VersionMigration> = new Map();
  private readonly usage: Map<string, VersionUsageRecord> = new Map();
  private readonly config: Required<VersionManagerConfig>;

  constructor(config: VersionManagerConfig) {
    this.config = {
      defaultVersion: config.defaultVersion,
      strategy: config.strategy,
      headerName: config.headerName ?? 'X-API-Version',
      queryParam: config.queryParam ?? 'api_version',
      strictMode: config.strictMode ?? false,
      autoMigrate: config.autoMigrate ?? true,
    };
  }

  /**
   * Register an API version with its metadata.
   */
  registerVersion(version: Omit<ApiVersion, 'major' | 'minor' | 'patch'>): void {
    const parsed = this.parseVersion(version.version);
    const full: ApiVersion = {
      ...version,
      ...parsed,
    };
    this.versions.set(version.version, full);
    this.usage.set(version.version, {
      version: version.version,
      requestCount: 0,
      uniqueClients: new Set(),
      lastUsedAt: '',
      errorRate: 0,
      errors: 0,
      totalRequests: 0,
    });
  }

  /**
   * Register a migration between two versions.
   */
  registerMigration(migration: VersionMigration): void {
    const key = `${migration.fromVersion}->${migration.toVersion}`;
    this.migrations.set(key, migration);
  }

  /**
   * Resolve the API version from an incoming request context.
   */
  resolve(context: {
    headers?: Record<string, string | undefined>;
    path?: string;
    query?: Record<string, string | undefined>;
    clientId?: string;
  }): VersionResolution {
    let requestedVersion: string | null = null;
    const warnings: string[] = [];

    // Extract version based on strategy
    switch (this.config.strategy) {
      case 'header':
        requestedVersion = context.headers?.[this.config.headerName] ??
          context.headers?.[this.config.headerName.toLowerCase()] ?? null;
        break;

      case 'path': {
        const match = context.path?.match(/\/v(\d+(?:\.\d+(?:\.\d+)?)?)\//);
        requestedVersion = match ? match[1]! : null;
        break;
      }

      case 'query':
        requestedVersion = context.query?.[this.config.queryParam] ?? null;
        break;

      case 'accept': {
        const accept = context.headers?.['accept'] ?? '';
        const vMatch = accept.match(/version=(\d+(?:\.\d+(?:\.\d+)?)?)/);
        requestedVersion = vMatch ? vMatch[1]! : null;
        break;
      }
    }

    const resolvedVersion = requestedVersion ?? this.config.defaultVersion;
    const version = this.versions.get(resolvedVersion);

    if (!version && this.config.strictMode) {
      throw new Error(`API version ${resolvedVersion} is not supported`);
    }

    if (version?.status === 'deprecated') {
      warnings.push(
        `API version ${resolvedVersion} is deprecated.` +
        (version.sunsetAt ? ` It will be removed on ${version.sunsetAt}.` : ''),
      );
    }

    if (version?.status === 'sunset') {
      throw new Error(
        `API version ${resolvedVersion} has been sunset and is no longer available.`,
      );
    }

    // Track usage
    const usageRecord = this.usage.get(resolvedVersion);
    if (usageRecord) {
      usageRecord.requestCount++;
      usageRecord.totalRequests++;
      usageRecord.lastUsedAt = new Date().toISOString();
      if (context.clientId) {
        usageRecord.uniqueClients.add(context.clientId);
      }
    }

    const sunsetDate = version?.sunsetAt;

    const resolution: VersionResolution = {
      requestedVersion,
      resolvedVersion,
      strategy: this.config.strategy,
      isDefault: requestedVersion === null,
      isDeprecated: version?.status === 'deprecated',
      ...(sunsetDate !== undefined ? { sunsetDate } : {}),
      warnings,
    };
    return resolution;
  }

  /**
   * Migrate request/response between API versions.
   */
  migrate(
    fromVersion: string,
    toVersion: string,
    data: unknown,
    direction: 'request' | 'response',
  ): unknown {
    const path = this.findMigrationPath(fromVersion, toVersion);
    if (!path.length) {
      if (this.config.strictMode) {
        throw new Error(`No migration path from ${fromVersion} to ${toVersion}`);
      }
      return data;
    }

    let result = data;
    for (const migration of path) {
      result = direction === 'request'
        ? migration.transformRequest(result)
        : migration.transformResponse(result);
    }
    return result;
  }

  /**
   * Deprecate a version with an optional sunset date.
   */
  deprecate(version: string, sunsetAt?: string): void {
    const v = this.versions.get(version);
    if (!v) throw new Error(`Version ${version} not found`);

    const updated: ApiVersion = {
      ...v,
      status: 'deprecated',
      deprecatedAt: new Date().toISOString(),
      ...(sunsetAt !== undefined ? { sunsetAt } : {}),
    };
    this.versions.set(version, updated);
  }

  /**
   * Sunset a version (make it unavailable).
   */
  sunset(version: string): void {
    const v = this.versions.get(version);
    if (!v) throw new Error(`Version ${version} not found`);

    const updated: ApiVersion = {
      ...v,
      status: 'sunset',
      sunsetAt: new Date().toISOString(),
    };
    this.versions.set(version, updated);
  }

  /**
   * Generate a compatibility matrix between all versions.
   */
  getCompatibilityMatrix(): Record<string, Record<string, boolean>> {
    const matrix: Record<string, Record<string, boolean>> = {};
    const versionKeys = [...this.versions.keys()];

    for (const from of versionKeys) {
      matrix[from] = {};
      for (const to of versionKeys) {
        matrix[from]![to] = from === to || this.findMigrationPath(from, to).length > 0;
      }
    }
    return matrix;
  }

  /**
   * Get usage analytics for all versions.
   */
  getUsageAnalytics(): {
    versions: Array<{
      version: string;
      status: VersionStatus;
      requestCount: number;
      uniqueClients: number;
      lastUsedAt: string;
      errorRate: number;
    }>;
    totalRequests: number;
    mostUsedVersion: string;
    deprecated: string[];
  } {
    const versions = [...this.versions.entries()].map(([key, v]) => {
      const usageRecord = this.usage.get(key);
      return {
        version: key,
        status: v.status,
        requestCount: usageRecord?.requestCount ?? 0,
        uniqueClients: usageRecord?.uniqueClients.size ?? 0,
        lastUsedAt: usageRecord?.lastUsedAt ?? '',
        errorRate: usageRecord ? (usageRecord.totalRequests > 0 ? usageRecord.errors / usageRecord.totalRequests : 0) : 0,
      };
    });

    const totalRequests = versions.reduce((sum, v) => sum + v.requestCount, 0);
    const mostUsed = versions.reduce(
      (max, v) => (v.requestCount > max.requestCount ? v : max),
      versions[0] ?? { version: 'none', requestCount: 0 },
    );

    return {
      versions,
      totalRequests,
      mostUsedVersion: mostUsed.version,
      deprecated: versions.filter((v) => v.status === 'deprecated').map((v) => v.version),
    };
  }

  /**
   * List all registered versions.
   */
  listVersions(): ApiVersion[] {
    return [...this.versions.values()].sort((a, b) => {
      if (a.major !== b.major) return b.major - a.major;
      if (a.minor !== b.minor) return b.minor - a.minor;
      return b.patch - a.patch;
    });
  }

  /**
   * Get a specific version.
   */
  getVersion(version: string): ApiVersion | undefined {
    return this.versions.get(version);
  }

  /**
   * Detect breaking changes between two versions.
   */
  detectBreakingChanges(fromVersion: string, toVersion: string): BreakingChange[] {
    const path = this.findMigrationPath(fromVersion, toVersion);
    const changes: BreakingChange[] = [];

    for (const migration of path) {
      const toVer = this.versions.get(migration.toVersion);
      if (toVer?.breakingChanges) {
        changes.push(...toVer.breakingChanges);
      }
    }
    return changes;
  }

  // -- Private helpers ------------------------------------------------------

  private parseVersion(version: string): { major: number; minor: number; patch: number } {
    const parts = version.split('.').map(Number);
    return {
      major: parts[0] ?? 0,
      minor: parts[1] ?? 0,
      patch: parts[2] ?? 0,
    };
  }

  private findMigrationPath(from: string, to: string): VersionMigration[] {
    if (from === to) return [];

    // BFS to find shortest migration path
    const visited = new Set<string>();
    const queue: Array<{ version: string; path: VersionMigration[] }> = [
      { version: from, path: [] },
    ];

    while (queue.length > 0) {
      const current = queue.shift()!;
      if (current.version === to) return current.path;
      if (visited.has(current.version)) continue;
      visited.add(current.version);

      for (const [key, migration] of this.migrations) {
        if (key.startsWith(`${current.version}->`)) {
          queue.push({
            version: migration.toVersion,
            path: [...current.path, migration],
          });
        }
      }
    }
    return [];
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _versionManager: ApiVersionManager | null = null;

export function getApiVersionManager(config?: VersionManagerConfig): ApiVersionManager {
  if (!_versionManager) {
    _versionManager = new ApiVersionManager(config ?? {
      defaultVersion: '1.0.0',
      strategy: 'header',
    });
  }
  return _versionManager;
}
