/**
 * API Version Router — Routes requests to versioned handler sets and
 * manages API version lifecycle (active, deprecated, sunset).
 *
 * Supports:
 *   - URL-prefix versioning (/v1/, /v2/)
 *   - Version deprecation with Sunset headers
 *   - Version-level middleware overrides
 *   - Automatic version detection from Accept header
 *
 * @module api/gateway/versionRouter
 */

import { createLogger } from '../../core/logging/logger.js';
import type { RouteHandler, GatewayRequest, GatewayResponse, GatewayMiddleware, HttpMethod } from './apiGateway.js';

const log = createLogger('version-router');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type VersionStatus = 'active' | 'deprecated' | 'sunset';

export interface VersionConfig {
  version: string;
  status: VersionStatus;
  /** Date when this version will be discontinued (ISO 8601) */
  sunsetDate?: string;
  /** Custom middleware for this version */
  middleware?: GatewayMiddleware[];
  /** Human-readable deprecation message */
  deprecationMessage?: string;
}

export interface VersionedRoute {
  method: HttpMethod;
  path: string;
  handler: RouteHandler;
  permission?: string;
  skipAuth?: boolean;
}

// ---------------------------------------------------------------------------
// Version Router
// ---------------------------------------------------------------------------

export class VersionRouter {
  private versions = new Map<string, VersionConfig>();
  private routes = new Map<string, VersionedRoute[]>();

  /** Register a new API version. */
  registerVersion(config: VersionConfig): void {
    this.versions.set(config.version, config);
    if (!this.routes.has(config.version)) {
      this.routes.set(config.version, []);
    }
    log.debug(`Registered API version: ${config.version} (${config.status})`);
  }

  /** Add a route to a specific version. */
  addRoute(version: string, route: VersionedRoute): void {
    const versionRoutes = this.routes.get(version);
    if (!versionRoutes) {
      throw new Error(`API version '${version}' not registered. Call registerVersion() first.`);
    }
    versionRoutes.push(route);
  }

  /** Add multiple routes to a version. */
  addRoutes(version: string, routes: VersionedRoute[]): void {
    for (const r of routes) this.addRoute(version, r);
  }

  /**
   * Resolve the version from a request path.
   * Extracts '/v1/...' pattern and returns version + remaining path.
   */
  resolveVersion(path: string): { version: string; remainingPath: string } | null {
    const match = /^\/v(\d+)(\/.*)?$/.exec(path);
    if (!match) return null;

    const version = `v${match[1]}`;
    const remainingPath = match[2] || '/';
    return { version, remainingPath };
  }

  /**
   * Create a middleware that adds deprecation headers for deprecated versions.
   */
  createDeprecationMiddleware(): GatewayMiddleware {
    return async (req: GatewayRequest, next: () => Promise<GatewayResponse>) => {
      const resolved = this.resolveVersion(req.path);
      if (!resolved) return next();

      const config = this.versions.get(resolved.version);
      if (!config) return next();

      const response = await next();

      if (config.status === 'deprecated') {
        response.headers['deprecation'] = 'true';
        if (config.sunsetDate) {
          response.headers['sunset'] = config.sunsetDate;
        }
        if (config.deprecationMessage) {
          response.headers['x-deprecation-notice'] = config.deprecationMessage;
        }
        log.warn(`Deprecated API version ${resolved.version} accessed`, {
          path: req.path,
          userId: req.userId,
        });
      }

      if (config.status === 'sunset') {
        return {
          status: 410,
          headers: {
            'content-type': 'application/json',
            ...(config.sunsetDate && { sunset: config.sunsetDate }),
          },
          body: {
            code: 'API_VERSION_SUNSET',
            message: `API version ${resolved.version} has been discontinued.${
              config.deprecationMessage ? ` ${config.deprecationMessage}` : ''
            }`,
          },
        };
      }

      return response;
    };
  }

  /** Get all registered versions with their status. */
  getVersions(): VersionConfig[] {
    return Array.from(this.versions.values());
  }

  /** Get routes for a specific version. */
  getRoutes(version: string): VersionedRoute[] {
    return this.routes.get(version) ?? [];
  }

  /**
   * Generate all route definitions with full versioned paths
   * (for registration with the ApiGateway).
   */
  generateRouteDefinitions(): Array<{
    method: HttpMethod;
    pattern: string;
    handler: RouteHandler;
    permission?: string;
    skipAuth?: boolean;
    middleware?: GatewayMiddleware[];
  }> {
    const result: Array<{
      method: HttpMethod;
      pattern: string;
      handler: RouteHandler;
      permission?: string;
      skipAuth?: boolean;
      middleware?: GatewayMiddleware[];
    }> = [];

    for (const [version, routes] of this.routes) {
      const config = this.versions.get(version);
      for (const route of routes) {
        const fullPath = `/${version}${route.path.startsWith('/') ? route.path : `/${route.path}`}`;
        const def: {
          method: HttpMethod;
          pattern: string;
          handler: RouteHandler;
          permission?: string;
          skipAuth?: boolean;
          middleware?: GatewayMiddleware[];
        } = {
          method: route.method,
          pattern: fullPath,
          handler: route.handler,
        };
        if (route.permission !== undefined) def.permission = route.permission;
        if (route.skipAuth !== undefined) def.skipAuth = route.skipAuth;
        if (config?.middleware !== undefined) def.middleware = config.middleware;
        result.push(def);
      }
    }

    return result;
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: VersionRouter | null = null;

export function getVersionRouter(): VersionRouter {
  if (!_instance) {
    _instance = new VersionRouter();
    // Register default versions
    _instance.registerVersion({ version: 'v1', status: 'active' });
    _instance.registerVersion({
      version: 'v2',
      status: 'active',
    });
  }
  return _instance;
}

export function resetVersionRouter(): void {
  _instance = null;
}
