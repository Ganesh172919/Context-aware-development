/**
 * API Gateway — Central request routing with versioning, middleware chain,
 * and metrics.
 *
 * Features:
 *   - Version-aware route registration (v1, v2, v3)
 *   - Composable middleware pipeline
 *   - Request/response logging
 *   - Automatic metrics collection
 *   - Error normalization
 *   - Content negotiation
 *
 * This module defines the gateway logic independently of any HTTP framework,
 * so it can be consumed by Express, Fastify, or the built-in Node HTTP server.
 */

import { createLogger } from '../core/logging/logger.js';
import { getEventBus, EventTopics } from '../core/events/eventBus.js';

const log = createLogger('api-gateway');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface GatewayRequest {
  method: string;
  path: string;
  headers: Record<string, string | string[] | undefined>;
  query: Record<string, string | string[] | undefined>;
  body: unknown;
  params: Record<string, string>;
  /** Authenticated user context (populated by auth middleware). */
  user?: {
    userId: string;
    tier: string;
    roles: string[];
    tenantId?: string;
  };
  /** Request ID for tracing. */
  requestId: string;
  /** Start time (high-res). */
  startTime: number;
}

export interface GatewayResponse {
  status: number;
  headers: Record<string, string>;
  body: unknown;
}

export type GatewayMiddleware = (
  req: GatewayRequest,
  next: () => Promise<GatewayResponse>,
) => Promise<GatewayResponse>;

export type RouteHandler = (req: GatewayRequest) => Promise<GatewayResponse>;

interface Route {
  method: string;
  pattern: string;
  regex: RegExp;
  paramNames: string[];
  handler: RouteHandler;
  version: string;
}

// ---------------------------------------------------------------------------
// Response helpers
// ---------------------------------------------------------------------------

export function jsonResponse(status: number, data: unknown, headers?: Record<string, string>): GatewayResponse {
  return {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
    body: data,
  };
}

export function errorResponse(status: number, code: string, message: string, details?: unknown): GatewayResponse {
  return jsonResponse(status, {
    error: { code, message, details, timestamp: new Date().toISOString() },
  });
}

// ---------------------------------------------------------------------------
// Route pattern → regex converter
// ---------------------------------------------------------------------------

function compilePattern(pattern: string): { regex: RegExp; paramNames: string[] } {
  const paramNames: string[] = [];
  const regexStr = pattern
    .replace(/:([a-zA-Z_][a-zA-Z0-9_]*)/g, (_, name) => {
      paramNames.push(name);
      return '([^/]+)';
    })
    .replace(/\//g, '\\/');

  return { regex: new RegExp(`^${regexStr}$`), paramNames };
}

// ---------------------------------------------------------------------------
// Gateway implementation
// ---------------------------------------------------------------------------

export class ApiGateway {
  private routes: Route[] = [];
  private globalMiddleware: GatewayMiddleware[] = [];
  private versionMiddleware = new Map<string, GatewayMiddleware[]>();

  private requestCount = 0;
  private errorCount = 0;

  /**
   * Add global middleware (applies to all routes).
   */
  use(middleware: GatewayMiddleware): this {
    this.globalMiddleware.push(middleware);
    return this;
  }

  /**
   * Add version-specific middleware.
   */
  useForVersion(version: string, middleware: GatewayMiddleware): this {
    const existing = this.versionMiddleware.get(version) ?? [];
    existing.push(middleware);
    this.versionMiddleware.set(version, existing);
    return this;
  }

  /**
   * Register a route.
   */
  route(
    method: string,
    path: string,
    handler: RouteHandler,
    options?: { version?: string },
  ): this {
    const version = options?.version ?? 'v1';
    const fullPath = `/${version}${path}`;
    const { regex, paramNames } = compilePattern(fullPath);

    this.routes.push({
      method: method.toUpperCase(),
      pattern: fullPath,
      regex,
      paramNames,
      handler,
      version,
    });

    log.debug('Route registered', { method: method.toUpperCase(), path: fullPath });
    return this;
  }

  // Convenience methods
  get(path: string, handler: RouteHandler, opts?: { version?: string }): this {
    return this.route('GET', path, handler, opts);
  }

  post(path: string, handler: RouteHandler, opts?: { version?: string }): this {
    return this.route('POST', path, handler, opts);
  }

  put(path: string, handler: RouteHandler, opts?: { version?: string }): this {
    return this.route('PUT', path, handler, opts);
  }

  patch(path: string, handler: RouteHandler, opts?: { version?: string }): this {
    return this.route('PATCH', path, handler, opts);
  }

  delete(path: string, handler: RouteHandler, opts?: { version?: string }): this {
    return this.route('DELETE', path, handler, opts);
  }

  /**
   * Handle an incoming request through the middleware pipeline.
   */
  async handle(req: GatewayRequest): Promise<GatewayResponse> {
    this.requestCount++;
    req.startTime = performance.now();

    try {
      // Match route
      const match = this.matchRoute(req.method, req.path);
      if (!match) {
        this.errorCount++;
        return errorResponse(404, 'NOT_FOUND', `No route matches ${req.method} ${req.path}`);
      }

      // Populate params
      req.params = match.params;

      // Build middleware chain: global → version-specific → handler
      const versionMw = this.versionMiddleware.get(match.route.version) ?? [];
      const allMiddleware = [...this.globalMiddleware, ...versionMw];

      // Execute middleware chain
      const response = await this.executeChain(req, allMiddleware, match.route.handler);

      // Emit metrics
      const durationMs = Math.round(performance.now() - req.startTime);
      log.debug('Request handled', {
        method: req.method,
        path: req.path,
        status: response.status,
        durationMs,
      });

      return response;
    } catch (err) {
      this.errorCount++;
      const message = err instanceof Error ? err.message : String(err);
      log.error('Request error', { method: req.method, path: req.path, error: message });

      getEventBus().emitSync('api.error', {
        timestamp: new Date().toISOString(),
        method: req.method,
        path: req.path,
        error: message,
      });

      return errorResponse(500, 'INTERNAL_ERROR', 'An unexpected error occurred');
    }
  }

  /**
   * Get gateway diagnostics.
   */
  diagnostics(): {
    routeCount: number;
    requestCount: number;
    errorCount: number;
    errorRate: number;
    routes: { method: string; pattern: string; version: string }[];
  } {
    return {
      routeCount: this.routes.length,
      requestCount: this.requestCount,
      errorCount: this.errorCount,
      errorRate: this.requestCount > 0 ? this.errorCount / this.requestCount : 0,
      routes: this.routes.map((r) => ({
        method: r.method,
        pattern: r.pattern,
        version: r.version,
      })),
    };
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  private matchRoute(
    method: string,
    path: string,
  ): { route: Route; params: Record<string, string> } | null {
    const upperMethod = method.toUpperCase();

    for (const route of this.routes) {
      if (route.method !== upperMethod && route.method !== 'ALL') continue;

      const match = route.regex.exec(path);
      if (!match) continue;

      const params: Record<string, string> = {};
      for (let i = 0; i < route.paramNames.length; i++) {
        const name = route.paramNames[i];
        const value = match[i + 1];
        if (name !== undefined && value !== undefined) params[name] = value;
      }

      return { route, params };
    }

    return null;
  }

  private async executeChain(
    req: GatewayRequest,
    middleware: GatewayMiddleware[],
    handler: RouteHandler,
  ): Promise<GatewayResponse> {
    let index = 0;

    const next = async (): Promise<GatewayResponse> => {
      if (index < middleware.length) {
        const mw = middleware[index++];
        if (mw) return mw(req, next);
      }
      return handler(req);
    };

    return next();
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: ApiGateway | null = null;

export function getApiGateway(): ApiGateway {
  if (!_instance) {
    _instance = new ApiGateway();
  }
  return _instance;
}

export function resetApiGateway(): void {
  _instance = null;
}
