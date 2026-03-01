/**
 * API Versioning — Version-aware route management and migration helpers.
 */

import { createLogger } from '../core/logging/logger.js';

const log = createLogger('api-versioning');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ApiVersion {
  version: string;
  status: 'stable' | 'beta' | 'deprecated' | 'sunset';
  releasedAt: string;
  deprecatedAt?: string;
  sunsetAt?: string;
  changelog: string[];
}

// ---------------------------------------------------------------------------
// Version Registry
// ---------------------------------------------------------------------------

export class ApiVersionRegistry {
  private versions: ApiVersion[] = [
    {
      version: 'v1', status: 'stable', releasedAt: '2026-01-01',
      changelog: ['Initial API release', 'Context CRUD', 'Agent runs', 'Basic search'],
    },
    {
      version: 'v2', status: 'stable', releasedAt: '2026-02-01',
      changelog: ['Webhook support', 'Team workspaces', 'Enhanced billing', 'Plugin marketplace'],
    },
    {
      version: 'v3', status: 'beta', releasedAt: '2026-03-01',
      changelog: ['Agent orchestration', 'Tool registry', 'Revenue analytics', 'Cost tracking'],
    },
  ];

  getVersion(version: string): ApiVersion | undefined {
    return this.versions.find(v => v.version === version);
  }

  getLatestStable(): ApiVersion | undefined {
    return [...this.versions].reverse().find(v => v.status === 'stable');
  }

  getAllVersions(): ApiVersion[] {
    return [...this.versions];
  }

  isSupported(version: string): boolean {
    const v = this.getVersion(version);
    return v ? v.status !== 'sunset' : false;
  }

  isDeprecated(version: string): boolean {
    return this.getVersion(version)?.status === 'deprecated';
  }

  /**
   * Extract version from a request path (e.g., "/v2/context" → "v2").
   */
  extractVersion(path: string): string | null {
    const match = path.match(/^\/(v\d+)\//);
    return match?.[1] ?? null;
  }

  /**
   * Get deprecation headers for a version.
   */
  getDeprecationHeaders(version: string): Record<string, string> {
    const v = this.getVersion(version);
    if (!v || v.status !== 'deprecated') return {};
    const latest = this.getLatestStable();
    return {
      'Deprecation': v.deprecatedAt ?? 'true',
      'Sunset': v.sunsetAt ?? '',
      'Link': `</api/${latest?.version ?? 'v1'}>; rel="successor-version"`,
    };
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: ApiVersionRegistry | null = null;
export function getApiVersionRegistry(): ApiVersionRegistry { if (!_instance) _instance = new ApiVersionRegistry(); return _instance; }
export function resetApiVersionRegistry(): void { _instance = null; }
