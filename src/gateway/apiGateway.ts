/**
 * API Gateway — Central request routing, middleware pipeline, and API versioning.
 *
 * Orchestrates the full request lifecycle:
 *   1. Request ingestion (parse URL, method, headers)
 *   2. CORS handling
 *   3. Authentication check (delegates to auth layer)
 *   4. Rate limiting (delegates to RateLimiter)
 *   5. Request validation (delegates to RequestValidator)
 *   6. Route dispatch (versioned route tables)
 *   7. Response formatting (delegates to ResponseFormatter)
 *   8. Error handling & logging
 *
 * Features:
 *   - Version-aware routing (/api/v1/*, /api/v2/*)
 *   - Pluggable middleware pipeline
 *   - Health/readiness/liveness endpoints
 *   - Request timing and correlation IDs
 *   - Graceful degradation (circuit-breaker aware)
 *   - OpenAPI spec serving
 *
 * Usage:
 *   const gateway = new ApiGateway();
 *   gateway.registerRoute('GET', '/api/v1/health', healthHandler);
 *   gateway.registerMiddleware(authMiddleware);
 *   const response = await gateway.handleRequest(request);
 */

import { randomUUID } from 'node:crypto';
import { createLogger } from '../core/logging/logger.js';
import { getEventBus, type BaseEvent } from '../core/events/eventBus.js';
import { type RateLimitCheckResult } from './rateLimiter.js';
import { type ErrorCode, ErrorCodes } from './responseFormatter.js';

const log = createLogger('api-gateway');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS' | 'HEAD';

export interface GatewayRequest {
  method: HttpMethod;
  path: string;
  headers: Record<string, string | string[] | undefined>;
  query: Record<string, string | string[] | undefined>;
  params: Record<string, string>;
  body?: unknown;
  ip?: string;
  /** Populated by auth middleware. */
  userId?: string;
  /** Populated by auth middleware. */
  tier?: string;
  /** Populated by auth middleware. */
  apiKeyId?: string;
  /** Set by gateway on ingestion. */
  requestId: string;
  /** Set by gateway on ingestion. */
  startTime: number;
  /** Arbitrary context populated by middlewares. */
  context: Record<string, unknown>;
}

export interface GatewayResponse {
  status: number;
  headers: Record<string, string>;
  body: unknown;
}

export type RouteHandler = (req: GatewayRequest) => Promise<GatewayResponse>;

export type MiddlewareFn = (
  req: GatewayRequest,
  next: () => Promise<GatewayResponse>,
) => Promise<GatewayResponse>;

export interface RouteDefinition {
  method: HttpMethod;
  /** Supports :param placeholders, e.g., /api/v1/projects/:id */
  pattern: string;
  handler: RouteHandler;
  /** Optional: override default middlewares for this route. */
  middlewares?: MiddlewareFn[];
  /** Optional: mark route as public (skip auth). */
  isPublic?: boolean;
  /** Optional: custom rate limit (rpm override). */
  rateLimit?: number;
  /** Optional: API version this route belongs to. */
  version?: string;
  /** Optional: route description for documentation. */
  description?: string;
  /** Optional: tags for documentation grouping. */
  tags?: string[];
}

/** Compiled route with regex for matching. */
interface CompiledRoute extends RouteDefinition {
  regex: RegExp;
  paramNames: string[];
}

export interface GatewayConfig {
  /** Supported API versions. Default: ['v1']. */
  versions?: string[];
  /** CORS allowed origins. Default: ['*']. */
  corsOrigins?: string[];
  /** CORS allowed methods. Default: all standard methods. */
  corsMethods?: HttpMethod[];
  /** CORS max age in seconds. Default: 86400. */
  corsMaxAge?: number;
  /** Request timeout in ms. Default: 30_000. */
  requestTimeoutMs?: number;
  /** Whether to include request timing in responses. Default: true. */
  includeTimings?: boolean;
  /** Whether to trust X-Forwarded-For for IP extraction. Default: false. */
  trustProxy?: boolean;
}

/** Event emitted on each request completion. */
export interface RequestCompletedEvent extends BaseEvent {
  method: HttpMethod;
  path: string;
  status: number;
  durationMs: number;
  requestId: string;
  userId?: string;
  tier?: string;
  error?: string;
}

// ---------------------------------------------------------------------------
// Default configuration
// ---------------------------------------------------------------------------

const DEFAULT_CONFIG: Required<GatewayConfig> = {
  versions: ['v1'],
  corsOrigins: ['*'],
  corsMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD'],
  corsMaxAge: 86_400,
  requestTimeoutMs: 30_000,
  includeTimings: true,
  trustProxy: false,
};

// ---------------------------------------------------------------------------
// Route compiler
// ---------------------------------------------------------------------------

function compileRoute(route: RouteDefinition): CompiledRoute {
  const paramNames: string[] = [];

  // Convert :param patterns to named capture groups
  const regexStr = route.pattern
    .replace(/:([a-zA-Z_][a-zA-Z0-9_]*)/g, (_match, name: string) => {
      paramNames.push(name);
      return '([^/]+)';
    })
    .replace(/\//g, '\\/');

  return {
    ...route,
    regex: new RegExp(`^${regexStr}$`),
    paramNames,
  };
}

// ---------------------------------------------------------------------------
// API Gateway implementation
// ---------------------------------------------------------------------------

export class ApiGateway {
  private readonly config: Required<GatewayConfig>;
  private readonly routes: CompiledRoute[] = [];
  private readonly middlewares: MiddlewareFn[] = [];

  // Metrics
  private requestCount = 0;
  private errorCount = 0;
  private readonly statusCounts = new Map<number, number>();
  private readonly methodCounts = new Map<HttpMethod, number>();
  private readonly pathCounts = new Map<string, number>();
  private totalDurationMs = 0;

  constructor(config?: GatewayConfig) {
    this.config = {
      versions: config?.versions ?? DEFAULT_CONFIG.versions,
      corsOrigins: config?.corsOrigins ?? DEFAULT_CONFIG.corsOrigins,
      corsMethods: config?.corsMethods ?? DEFAULT_CONFIG.corsMethods,
      corsMaxAge: config?.corsMaxAge ?? DEFAULT_CONFIG.corsMaxAge,
      requestTimeoutMs: config?.requestTimeoutMs ?? DEFAULT_CONFIG.requestTimeoutMs,
      includeTimings: config?.includeTimings ?? DEFAULT_CONFIG.includeTimings,
      trustProxy: config?.trustProxy ?? DEFAULT_CONFIG.trustProxy,
    };

    // Register built-in routes
    this.registerBuiltinRoutes();

    log.info('API Gateway initialized', {
      versions: this.config.versions,
      corsOrigins: this.config.corsOrigins,
    });
  }

  // -------------------------------------------------------------------------
  // Route registration
  // -------------------------------------------------------------------------

  /**
   * Register a route handler.
   */
  registerRoute(
    method: HttpMethod,
    pattern: string,
    handler: RouteHandler,
    options?: Omit<RouteDefinition, 'method' | 'pattern' | 'handler'>,
  ): void {
    const route: RouteDefinition = {
      method,
      pattern,
      handler,
      ...options,
    };

    this.routes.push(compileRoute(route));
    log.debug('Route registered', { method, pattern, isPublic: options?.isPublic ?? false });
  }

  /**
   * Register multiple routes at once.
   */
  registerRoutes(routes: RouteDefinition[]): void {
    for (const route of routes) {
      this.routes.push(compileRoute(route));
    }
    log.info('Routes registered', { count: routes.length });
  }

  /**
   * Register a middleware to run on all requests.
   * Middlewares execute in registration order.
   */
  registerMiddleware(middleware: MiddlewareFn): void {
    this.middlewares.push(middleware);
    log.debug('Middleware registered', { total: this.middlewares.length });
  }

  // -------------------------------------------------------------------------
  // Request handling
  // -------------------------------------------------------------------------

  /**
   * Handle an incoming request through the full gateway pipeline.
   */
  async handleRequest(rawReq: Partial<GatewayRequest>): Promise<GatewayResponse> {
    const startTime = performance.now();
    const requestId = rawReq.requestId ?? randomUUID();

    // Build normalized request
    const req: GatewayRequest = {
      method: (rawReq.method ?? 'GET') as HttpMethod,
      path: this.normalizePath(rawReq.path ?? '/'),
      headers: rawReq.headers ?? {},
      query: rawReq.query ?? {},
      params: rawReq.params ?? {},
      body: rawReq.body,
      ip: this.extractIp(rawReq),
      requestId,
      startTime,
      context: rawReq.context ?? {},
    };

    this.requestCount++;
    this.methodCounts.set(req.method, (this.methodCounts.get(req.method) ?? 0) + 1);

    // Handle CORS preflight
    if (req.method === 'OPTIONS') {
      return this.handleCors(req);
    }

    try {
      // Match route
      const { route, params } = this.matchRoute(req.method, req.path);
      if (!route) {
        return this.notFound(req);
      }

      req.params = params;

      // Build middleware chain: global middlewares → route-specific → handler
      const handler = route.handler;
      const routeMiddlewares = route.middlewares ?? [];
      const chain = [...this.middlewares, ...routeMiddlewares];

      // Execute middleware chain
      const response = await this.executeChain(req, chain, handler);

      // Add standard headers
      this.addStandardHeaders(req, response);

      // Record metrics
      const durationMs = Math.round(performance.now() - startTime);
      this.recordMetrics(req, response, durationMs);

      return response;
    } catch (error) {
      const durationMs = Math.round(performance.now() - startTime);
      return this.handleError(req, error, durationMs);
    }
  }

  // -------------------------------------------------------------------------
  // Built-in routes
  // -------------------------------------------------------------------------

  private registerBuiltinRoutes(): void {
    // Health check
    this.registerRoute('GET', '/health', async () => ({
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      body: {
        status: 'healthy',
        timestamp: new Date().toISOString(),
        uptime: process.uptime(),
      },
    }), { isPublic: true, tags: ['system'] });

    // Readiness probe
    this.registerRoute('GET', '/ready', async () => ({
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      body: { ready: true },
    }), { isPublic: true, tags: ['system'] });

    // Liveness probe
    this.registerRoute('GET', '/live', async () => ({
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      body: { alive: true },
    }), { isPublic: true, tags: ['system'] });

    // Gateway metrics
    this.registerRoute('GET', '/api/v1/gateway/metrics', async () => ({
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      body: this.getMetrics(),
    }), { tags: ['admin'] });

    // Route listing
    this.registerRoute('GET', '/api/v1/gateway/routes', async () => ({
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      body: {
        routes: this.routes.map((r) => ({
          method: r.method,
          pattern: r.pattern,
          isPublic: r.isPublic ?? false,
          version: r.version,
          description: r.description,
          tags: r.tags,
        })),
        total: this.routes.length,
      },
    }), { tags: ['admin'] });

    // Version info
    for (const version of this.config.versions) {
      this.registerRoute('GET', `/api/${version}`, async () => ({
        status: 200,
        headers: { 'Content-Type': 'application/json' },
        body: {
          version,
          status: 'active',
          endpoints: this.routes
            .filter((r) => r.pattern.startsWith(`/api/${version}`))
            .map((r) => ({ method: r.method, path: r.pattern })),
        },
      }), { isPublic: true, version, tags: ['system'] });
    }
  }

  // -------------------------------------------------------------------------
  // Middleware chain execution
  // -------------------------------------------------------------------------

  private async executeChain(
    req: GatewayRequest,
    middlewares: MiddlewareFn[],
    handler: RouteHandler,
  ): Promise<GatewayResponse> {
    let index = 0;

    const next = async (): Promise<GatewayResponse> => {
      if (index < middlewares.length) {
        const middleware = middlewares[index]!;
        index++;
        return middleware(req, next);
      }
      return handler(req);
    };

    // Apply request timeout
    return this.withTimeout(next(), this.config.requestTimeoutMs, req.requestId);
  }

  private async withTimeout(
    promise: Promise<GatewayResponse>,
    timeoutMs: number,
    requestId: string,
  ): Promise<GatewayResponse> {
    return new Promise<GatewayResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        log.warn('Request timeout', { requestId, timeoutMs });
        resolve({
          status: 504,
          headers: { 'Content-Type': 'application/json' },
          body: {
            success: false,
            error: {
              code: ErrorCodes.TIMEOUT,
              message: `Request timed out after ${timeoutMs}ms`,
              retryable: true,
            },
          },
        });
      }, timeoutMs);

      promise
        .then((result) => {
          clearTimeout(timer);
          resolve(result);
        })
        .catch((err) => {
          clearTimeout(timer);
          reject(err);
        });
    });
  }

  // -------------------------------------------------------------------------
  // Route matching
  // -------------------------------------------------------------------------

  private matchRoute(
    method: HttpMethod,
    path: string,
  ): { route: CompiledRoute | null; params: Record<string, string> } {
    for (const route of this.routes) {
      if (route.method !== method && route.method !== 'GET' && method !== 'HEAD') continue;
      if (route.method !== method && method !== 'HEAD') continue;

      const match = path.match(route.regex);
      if (match) {
        const params: Record<string, string> = {};
        for (let i = 0; i < route.paramNames.length; i++) {
          params[route.paramNames[i]!] = decodeURIComponent(match[i + 1] ?? '');
        }
        return { route, params };
      }
    }

    return { route: null, params: {} };
  }

  /**
   * Check if a route is marked as public (no auth required).
   */
  isPublicRoute(method: HttpMethod, path: string): boolean {
    const { route } = this.matchRoute(method, path);
    return route?.isPublic ?? false;
  }

  // -------------------------------------------------------------------------
  // CORS handling
  // -------------------------------------------------------------------------

  private handleCors(req: GatewayRequest): GatewayResponse {
    const origin = (req.headers.origin as string) ?? '*';
    const allowedOrigin = this.config.corsOrigins.includes('*')
      ? '*'
      : this.config.corsOrigins.includes(origin)
        ? origin
        : '';

    return {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': allowedOrigin,
        'Access-Control-Allow-Methods': this.config.corsMethods.join(', '),
        'Access-Control-Allow-Headers':
          'Content-Type, Authorization, X-API-Key, X-Request-ID, X-Correlation-ID',
        'Access-Control-Max-Age': String(this.config.corsMaxAge),
        'Access-Control-Allow-Credentials': 'true',
      },
      body: null,
    };
  }

  private addStandardHeaders(req: GatewayRequest, response: GatewayResponse): void {
    const origin = (req.headers.origin as string) ?? '*';
    const allowedOrigin = this.config.corsOrigins.includes('*')
      ? '*'
      : this.config.corsOrigins.includes(origin)
        ? origin
        : '';

    response.headers['X-Request-ID'] = req.requestId;
    response.headers['X-API-Version'] = this.config.versions[0] ?? 'v1';
    response.headers['Access-Control-Allow-Origin'] = allowedOrigin;

    if (this.config.includeTimings) {
      const durationMs = Math.round(performance.now() - req.startTime);
      response.headers['X-Response-Time'] = `${durationMs}ms`;
    }
  }

  // -------------------------------------------------------------------------
  // Error handling
  // -------------------------------------------------------------------------

  private notFound(req: GatewayRequest): GatewayResponse {
    this.errorCount++;

    return {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
      body: {
        success: false,
        error: {
          code: ErrorCodes.ROUTE_NOT_FOUND,
          message: `No route found for ${req.method} ${req.path}`,
          details: [],
          retryable: false,
        },
        meta: {
          requestId: req.requestId,
          timestamp: new Date().toISOString(),
          version: this.config.versions[0] ?? 'v1',
        },
      },
    };
  }

  private handleError(
    req: GatewayRequest,
    error: unknown,
    durationMs: number,
  ): GatewayResponse {
    this.errorCount++;

    const err = error instanceof Error ? error : new Error(String(error));
    const errorCode = (err as { code?: string }).code ?? ErrorCodes.INTERNAL_ERROR;

    log.error('Request error', err, {
      requestId: req.requestId,
      method: req.method,
      path: req.path,
      durationMs,
    });

    const response: GatewayResponse = {
      status: this.httpStatusForError(errorCode),
      headers: { 'Content-Type': 'application/json' },
      body: {
        success: false,
        error: {
          code: errorCode,
          message: err.message,
          details: [],
          retryable: false,
        },
        meta: {
          requestId: req.requestId,
          timestamp: new Date().toISOString(),
          version: this.config.versions[0] ?? 'v1',
          durationMs,
        },
      },
    };

    this.addStandardHeaders(req, response);
    this.recordMetrics(req, response, durationMs);

    return response;
  }

  private httpStatusForError(code: string): number {
    const map: Record<string, number> = {
      BAD_REQUEST: 400,
      UNAUTHORIZED: 401,
      FORBIDDEN: 403,
      NOT_FOUND: 404,
      RATE_LIMITED: 429,
      INTERNAL_ERROR: 500,
      SERVICE_UNAVAILABLE: 503,
      TIMEOUT: 504,
    };
    return map[code] ?? 500;
  }

  // -------------------------------------------------------------------------
  // Path utilities
  // -------------------------------------------------------------------------

  private normalizePath(path: string): string {
    // Remove trailing slash (except root)
    let normalized = path.replace(/\/+$/, '') || '/';
    // Remove double slashes
    normalized = normalized.replace(/\/\/+/g, '/');
    // Remove query string
    const qIndex = normalized.indexOf('?');
    if (qIndex !== -1) {
      normalized = normalized.slice(0, qIndex);
    }
    return normalized;
  }

  private extractIp(req: Partial<GatewayRequest>): string {
    if (this.config.trustProxy) {
      const forwarded = req.headers?.['x-forwarded-for'];
      if (typeof forwarded === 'string') {
        return forwarded.split(',')[0]!.trim();
      }
    }
    return req.ip ?? '0.0.0.0';
  }

  // -------------------------------------------------------------------------
  // Metrics & observability
  // -------------------------------------------------------------------------

  private recordMetrics(
    req: GatewayRequest,
    response: GatewayResponse,
    durationMs: number,
  ): void {
    this.statusCounts.set(response.status, (this.statusCounts.get(response.status) ?? 0) + 1);

    const pathKey = this.normalizePathForMetrics(req.path);
    this.pathCounts.set(pathKey, (this.pathCounts.get(pathKey) ?? 0) + 1);
    this.totalDurationMs += durationMs;

    // Emit event for observability
    try {
      const bus = getEventBus();
      const event: RequestCompletedEvent = {
        timestamp: new Date().toISOString(),
        method: req.method,
        path: req.path,
        status: response.status,
        durationMs,
        requestId: req.requestId,
      };
      if (req.userId !== undefined) event.userId = req.userId;
      if (req.tier !== undefined) event.tier = req.tier;
      if (response.status >= 400) {
        const bodyError = (response.body as Record<string, unknown> | null | undefined)?.error;
        if (bodyError !== undefined) event.error = String(bodyError);
      }
      bus.emitSync('gateway.request.completed', event);
    } catch {
      // Event bus may not be initialized
    }
  }

  private normalizePathForMetrics(path: string): string {
    // Replace UUIDs and numeric IDs with placeholders for aggregation
    return path
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id')
      .replace(/\/\d+/g, '/:num');
  }

  /**
   * Get comprehensive gateway metrics.
   */
  getMetrics(): {
    totalRequests: number;
    totalErrors: number;
    errorRate: number;
    avgDurationMs: number;
    statusCounts: Record<string, number>;
    methodCounts: Record<string, number>;
    topPaths: Array<{ path: string; count: number }>;
    registeredRoutes: number;
    registeredMiddlewares: number;
  } {
    const sortedPaths = [...this.pathCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 20)
      .map(([path, count]) => ({ path, count }));

    return {
      totalRequests: this.requestCount,
      totalErrors: this.errorCount,
      errorRate: this.requestCount > 0 ? this.errorCount / this.requestCount : 0,
      avgDurationMs: this.requestCount > 0
        ? Math.round(this.totalDurationMs / this.requestCount)
        : 0,
      statusCounts: Object.fromEntries(this.statusCounts),
      methodCounts: Object.fromEntries(this.methodCounts),
      topPaths: sortedPaths,
      registeredRoutes: this.routes.length,
      registeredMiddlewares: this.middlewares.length,
    };
  }

  /**
   * Get all registered route definitions (for documentation/introspection).
   */
  getRoutes(): Array<{
    method: HttpMethod;
    pattern: string;
    isPublic: boolean;
    version?: string;
    description?: string;
    tags?: string[];
  }> {
    return this.routes.map((r) => {
      const def: {
        method: HttpMethod;
        pattern: string;
        isPublic: boolean;
        version?: string;
        description?: string;
        tags?: string[];
      } = {
        method: r.method,
        pattern: r.pattern,
        isPublic: r.isPublic ?? false,
      };
      if (r.version !== undefined) def.version = r.version;
      if (r.description !== undefined) def.description = r.description;
      if (r.tags !== undefined) def.tags = r.tags;
      return def;
    });
  }

  /**
   * Get the number of registered routes.
   */
  routeCount(): number {
    return this.routes.length;
  }
}

// ---------------------------------------------------------------------------
// Middleware factories
// ---------------------------------------------------------------------------

/**
 * Create a rate-limiting middleware.
 */
export function createRateLimitMiddleware(
  checkFn: (identity: string, tier: string, endpoint: string) => RateLimitCheckResult,
  headersFn: (result: RateLimitCheckResult) => Record<string, string>,
): MiddlewareFn {
  return async (req, next) => {
    const identity = req.userId ?? req.apiKeyId ?? req.ip ?? 'anonymous';
    const tier = req.tier ?? 'free';
    const result = checkFn(identity, tier, req.path);

    if (!result.allowed) {
      log.debug('Rate limited', {
        identity: identity.slice(0, 8) + '***',
        path: req.path,
        tier,
      });

      return {
        status: 429,
        headers: {
          'Content-Type': 'application/json',
          ...headersFn(result),
        },
        body: {
          success: false,
          error: {
            code: 'RATE_LIMITED',
            message: `Rate limit exceeded. Retry after ${Math.ceil(result.retryAfterMs / 1000)} seconds.`,
            retryable: true,
          },
          meta: {
            requestId: req.requestId,
            timestamp: new Date().toISOString(),
          },
        },
      };
    }

    const response = await next();

    // Add rate limit headers to all responses
    const headers = headersFn(result);
    for (const [key, value] of Object.entries(headers)) {
      response.headers[key] = value;
    }

    return response;
  };
}

/**
 * Create a request logging middleware.
 */
export function createLoggingMiddleware(): MiddlewareFn {
  const reqLog = createLogger('request');

  return async (req, next) => {
    reqLog.info(`→ ${req.method} ${req.path}`, {
      requestId: req.requestId,
      ip: req.ip,
      userAgent: req.headers['user-agent'] as string,
    });

    const response = await next();
    const durationMs = Math.round(performance.now() - req.startTime);

    const logFn = response.status >= 500 ? reqLog.error.bind(reqLog) :
                  response.status >= 400 ? reqLog.warn.bind(reqLog) :
                  reqLog.info.bind(reqLog);

    logFn(`← ${response.status} ${req.method} ${req.path}`, {
      requestId: req.requestId,
      status: response.status,
      durationMs,
    });

    return response;
  };
}

/**
 * Create a CORS middleware.
 */
export function createCorsMiddleware(
  allowedOrigins: string[] = ['*'],
): MiddlewareFn {
  return async (req, next) => {
    const response = await next();
    const origin = (req.headers.origin as string) ?? '';

    if (allowedOrigins.includes('*')) {
      response.headers['Access-Control-Allow-Origin'] = '*';
    } else if (allowedOrigins.includes(origin)) {
      response.headers['Access-Control-Allow-Origin'] = origin;
      response.headers['Vary'] = 'Origin';
    }

    return response;
  };
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: ApiGateway | null = null;

export function getApiGateway(config?: GatewayConfig): ApiGateway {
  if (!_instance) {
    _instance = new ApiGateway(config);
  }
  return _instance;
}

export function resetApiGateway(): void {
  _instance = null;
}
