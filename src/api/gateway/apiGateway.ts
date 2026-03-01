/**
 * API Gateway — Central request routing with versioning, middleware pipeline,
 * tenant injection, and unified error handling.
 *
 * Responsibilities:
 *   1. Route requests to versioned handlers (/v1/*, /v2/*)
 *   2. Execute middleware pipeline (auth → rate-limit → tenant → handler)
 *   3. Normalize error responses across all endpoints
 *   4. Emit request/response metrics for observability
 *
 * @module api/gateway/apiGateway
 */

import { createLogger } from '../../core/logging/logger.js';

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
  body?: unknown;
  /** Injected by auth middleware */
  userId?: string;
  /** Injected by tenant middleware */
  tenantId?: string;
  /** Injected by auth middleware */
  apiKeyId?: string;
  /** Raw IP for rate-limiting */
  ip?: string;
  /** Request start timestamp */
  startedAt: number;
  /** Unique request ID for tracing */
  requestId: string;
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

export interface RouteDefinition {
  method: HttpMethod;
  /** Path pattern, e.g. '/v1/contexts/:id' */
  pattern: string;
  handler: RouteHandler;
  /** Middleware overrides for this specific route */
  middleware?: GatewayMiddleware[];
  /** Skip default auth for this route (e.g. health check) */
  skipAuth?: boolean;
  /** Required RBAC permission */
  permission?: string;
}

// ---------------------------------------------------------------------------
// Route Matching
// ---------------------------------------------------------------------------

interface MatchedRoute {
  route: RouteDefinition;
  params: Record<string, string>;
}

function matchRoute(
  method: HttpMethod,
  path: string,
  routes: RouteDefinition[],
): MatchedRoute | null {
  const normalizedPath = path.replace(/\/+$/, '') || '/';
  for (const route of routes) {
    if (route.method !== method && route.method !== 'GET' && method !== 'HEAD') continue;
    if (route.method !== method && method !== 'HEAD') continue;

    const patternParts = route.pattern.replace(/\/+$/, '').split('/');
    const pathParts = normalizedPath.split('/');

    if (patternParts.length !== pathParts.length) continue;

    const params: Record<string, string> = {};
    let matched = true;

    for (let i = 0; i < patternParts.length; i++) {
      const pp = patternParts[i];
      const pathPart = pathParts[i];
      if (pp === undefined || pathPart === undefined) {
        matched = false;
        break;
      }
      if (pp.startsWith(':')) {
        params[pp.slice(1)] = decodeURIComponent(pathPart);
      } else if (pp !== pathPart) {
        matched = false;
        break;
      }
    }

    if (matched) return { route, params };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Error Envelope
// ---------------------------------------------------------------------------

export interface GatewayError {
  code: string;
  message: string;
  details?: unknown;
  requestId: string;
  timestamp: string;
}

function errorResponse(
  status: number,
  code: string,
  message: string,
  requestId: string,
  details?: unknown,
): GatewayResponse {
  const body: GatewayError = {
    code,
    message,
    requestId,
    timestamp: new Date().toISOString(),
    ...(details !== undefined && { details }),
  };
  return {
    status,
    headers: { 'content-type': 'application/json' },
    body,
  };
}

// ---------------------------------------------------------------------------
// Request ID Generator
// ---------------------------------------------------------------------------

let requestCounter = 0;

export function generateRequestId(): string {
  const timestamp = Date.now().toString(36);
  const counter = (requestCounter++).toString(36).padStart(4, '0');
  const random = Math.random().toString(36).slice(2, 8);
  return `req_${timestamp}_${counter}_${random}`;
}

// ---------------------------------------------------------------------------
// API Gateway
// ---------------------------------------------------------------------------

export interface GatewayConfig {
  /** Maximum request body size in bytes (default: 1MB) */
  maxBodySize?: number;
  /** Request timeout in ms (default: 30000) */
  requestTimeoutMs?: number;
  /** Enable CORS (default: true) */
  enableCors?: boolean;
  /** Allowed origins for CORS */
  allowedOrigins?: string[];
  /** Global middleware applied to all routes */
  globalMiddleware?: GatewayMiddleware[];
}

const DEFAULT_GATEWAY_CONFIG: Required<GatewayConfig> = {
  maxBodySize: 1_048_576,
  requestTimeoutMs: 30_000,
  enableCors: true,
  allowedOrigins: ['*'],
  globalMiddleware: [],
};

export class ApiGateway {
  private routes: RouteDefinition[] = [];
  private config: Required<GatewayConfig>;
  private globalMiddleware: GatewayMiddleware[] = [];
  private requestCount = 0;
  private errorCount = 0;
  private totalLatencyMs = 0;

  constructor(config?: GatewayConfig) {
    this.config = { ...DEFAULT_GATEWAY_CONFIG, ...config };
    this.globalMiddleware = this.config.globalMiddleware;
  }

  // ---- Route Registration -------------------------------------------------

  /** Register a route definition. */
  registerRoute(route: RouteDefinition): void {
    this.routes.push(route);
    log.debug(`Registered route: ${route.method} ${route.pattern}`);
  }

  /** Register multiple routes at once. */
  registerRoutes(routes: RouteDefinition[]): void {
    for (const r of routes) this.registerRoute(r);
  }

  /** Add global middleware (applied to all routes in order). */
  use(middleware: GatewayMiddleware): void {
    this.globalMiddleware.push(middleware);
  }

  // ---- Convenience route helpers ------------------------------------------

  get(pattern: string, handler: RouteHandler, opts?: Partial<RouteDefinition>): void {
    this.registerRoute({ method: 'GET', pattern, handler, ...opts });
  }

  post(pattern: string, handler: RouteHandler, opts?: Partial<RouteDefinition>): void {
    this.registerRoute({ method: 'POST', pattern, handler, ...opts });
  }

  put(pattern: string, handler: RouteHandler, opts?: Partial<RouteDefinition>): void {
    this.registerRoute({ method: 'PUT', pattern, handler, ...opts });
  }

  patch(pattern: string, handler: RouteHandler, opts?: Partial<RouteDefinition>): void {
    this.registerRoute({ method: 'PATCH', pattern, handler, ...opts });
  }

  delete(pattern: string, handler: RouteHandler, opts?: Partial<RouteDefinition>): void {
    this.registerRoute({ method: 'DELETE', pattern, handler, ...opts });
  }

  // ---- Request Handling ---------------------------------------------------

  /** Handle an incoming request through the full middleware + routing pipeline. */
  async handleRequest(req: GatewayRequest): Promise<GatewayResponse> {
    const start = Date.now();
    this.requestCount++;

    try {
      // CORS preflight
      if (req.method === 'OPTIONS' && this.config.enableCors) {
        return this.handleCorsPreFlight(req);
      }

      // Route matching
      const matched = matchRoute(req.method, req.path, this.routes);
      if (!matched) {
        this.errorCount++;
        return errorResponse(404, 'NOT_FOUND', `No route for ${req.method} ${req.path}`, req.requestId);
      }

      // Attach route params to the request query for handler access
      for (const [k, v] of Object.entries(matched.params)) {
        req.query[k] = v;
      }

      // Build middleware chain: global → route-specific → handler
      const routeMiddleware = matched.route.middleware ?? [];
      const chain = [...this.globalMiddleware, ...routeMiddleware];

      // Execute chain
      const response = await this.executeChain(req, chain, matched.route.handler);

      // Add CORS headers
      if (this.config.enableCors) {
        this.addCorsHeaders(req, response);
      }

      // Add standard headers
      response.headers['x-request-id'] = req.requestId;
      response.headers['x-response-time'] = `${Date.now() - start}ms`;

      return response;
    } catch (err) {
      this.errorCount++;
      const message = err instanceof Error ? err.message : 'Internal server error';
      log.error(`Request failed: ${req.method} ${req.path}`, { error: message, requestId: req.requestId });
      return errorResponse(500, 'INTERNAL_ERROR', message, req.requestId);
    } finally {
      this.totalLatencyMs += Date.now() - start;
      log.debug(`${req.method} ${req.path} completed in ${Date.now() - start}ms`, {
        requestId: req.requestId,
      });
    }
  }

  // ---- Middleware Chain Execution -----------------------------------------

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

  // ---- CORS ---------------------------------------------------------------

  private handleCorsPreFlight(req: GatewayRequest): GatewayResponse {
    const response: GatewayResponse = {
      status: 204,
      headers: {},
      body: null,
    };
    this.addCorsHeaders(req, response);
    response.headers['access-control-max-age'] = '86400';
    return response;
  }

  private addCorsHeaders(req: GatewayRequest, response: GatewayResponse): void {
    const origin = (req.headers['origin'] as string) ?? '*';
    const allowedOrigins = this.config.allowedOrigins;

    if (allowedOrigins.includes('*') || allowedOrigins.includes(origin)) {
      response.headers['access-control-allow-origin'] = origin;
    }

    response.headers['access-control-allow-methods'] = 'GET, POST, PUT, PATCH, DELETE, OPTIONS';
    response.headers['access-control-allow-headers'] =
      'Content-Type, Authorization, X-API-Key, X-Request-ID, X-Tenant-ID';
    response.headers['access-control-allow-credentials'] = 'true';
    response.headers['access-control-expose-headers'] = 'X-Request-ID, X-Response-Time, X-RateLimit-Remaining';
  }

  // ---- Metrics ------------------------------------------------------------

  /** Get gateway operational metrics. */
  getMetrics(): GatewayMetrics {
    return {
      totalRequests: this.requestCount,
      totalErrors: this.errorCount,
      errorRate: this.requestCount > 0 ? this.errorCount / this.requestCount : 0,
      avgLatencyMs: this.requestCount > 0 ? this.totalLatencyMs / this.requestCount : 0,
      registeredRoutes: this.routes.length,
      activeMiddleware: this.globalMiddleware.length,
    };
  }

  /** Reset operational metrics (useful for testing or periodic resets). */
  resetMetrics(): void {
    this.requestCount = 0;
    this.errorCount = 0;
    this.totalLatencyMs = 0;
  }

  /** List all registered routes (for documentation/debugging). */
  listRoutes(): Array<{ method: HttpMethod; pattern: string; skipAuth: boolean; permission?: string }> {
    return this.routes.map((r) => ({
      method: r.method,
      pattern: r.pattern,
      skipAuth: r.skipAuth ?? false,
      ...(r.permission !== undefined && { permission: r.permission }),
    }));
  }
}

export interface GatewayMetrics {
  totalRequests: number;
  totalErrors: number;
  errorRate: number;
  avgLatencyMs: number;
  registeredRoutes: number;
  activeMiddleware: number;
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
