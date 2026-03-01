/**
 * Infrastructure Middleware
 *
 * Composable middleware functions for Next.js API route handlers.
 * Each middleware wraps a standard `(Request) => Promise<Response>` handler
 * and returns the same signature, enabling clean composition.
 *
 * Usage in a Next.js route:
 *
 *   import { withInfra } from '@/server/middleware/infraMiddleware';
 *   export const GET = withInfra(async (request) => {
 *     return Response.json({ ok: true });
 *   });
 */
import { createLogger } from '../../core/logging/logger.js';
import { getTracer, type Span } from '../../observability/tracing.js';
import { getMetricsCollector, METRICS } from '../../observability/metricsCollector.js';
import { getUsageMeter } from '../../billing/usageMeter.js';
import { validateInput, validateUrlPath } from '../../security/inputValidator.js';
import { validateHeaders } from '../../security/inputValidator.js';
import { stripSecrets } from '../../agent/safety/outputFilter.js';
import { getAuditLogger } from '../../security/auditLog.js';
import { RateLimiter } from '../../auth/rateLimiter.js';
import { bootstrapServer, isBootstrapped } from '../bootstrap.js';

const log = createLogger('infra-middleware');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type RouteHandler = (request: Request) => Promise<Response>;

export interface InfraOptions {
  /** Enable distributed tracing span. Default: true */
  tracing?: boolean;
  /** Enable input validation on request body. Default: true */
  inputValidation?: boolean;
  /** Enable rate limiting. Default: false (use v1Handler's Supabase-based RL) */
  rateLimiting?: boolean;
  /** Rate limit: requests per minute. Default: 60 */
  rateLimit?: number;
  /** Enable audit logging. Default: false */
  audit?: boolean;
  /** Audit action name. */
  auditAction?: string;
  /** Enable usage metering. Default: false (v1Handler handles it) */
  metering?: boolean;
  /** Enable metrics collection (latency, status codes). Default: true */
  metrics?: boolean;
  /** Route label for metrics. */
  route?: string;
}

// ---------------------------------------------------------------------------
// Individual middleware wrappers
// ---------------------------------------------------------------------------

/**
 * Wrap a handler with distributed tracing.
 */
export function withTracing(handler: RouteHandler, routeName?: string): RouteHandler {
  return async (request: Request): Promise<Response> => {
    const tracer = getTracer();
    const method = request.method;
    const url = new URL(request.url);
    const operationName = routeName ?? `${method} ${url.pathname}`;

    return tracer.trace(operationName, async (span: Span) => {
      span.setAttributes({
        'http.method': method,
        'http.url': url.pathname,
        'http.host': url.host,
      });

      const response = await handler(request);

      span.setAttribute('http.status_code', response.status);

      // Attach trace ID to response
      const headers = new Headers(response.headers);
      headers.set('x-trace-id', span.traceId);
      headers.set('x-span-id', span.spanId);

      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    });
  };
}

/**
 * Wrap a handler with input validation (body + URL path).
 */
export function withInputValidation(handler: RouteHandler): RouteHandler {
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);

    // Validate URL path
    const pathResult = validateUrlPath(url.pathname);
    if (!pathResult.valid) {
      log.warn('Path validation failed', { path: url.pathname, violations: pathResult.violations });
      return Response.json(
        { error: 'Invalid request path', violations: pathResult.violations },
        { status: 400 },
      );
    }

    // Validate headers
    const headerObj: Record<string, string> = {};
    request.headers.forEach((value, key) => { headerObj[key] = value; });
    const headerResult = validateHeaders(headerObj);
    if (!headerResult.valid) {
      log.warn('Header validation failed', { violations: headerResult.violations });
      return Response.json(
        { error: 'Invalid request headers', violations: headerResult.violations },
        { status: 400 },
      );
    }

    // Validate body for POST/PUT/PATCH
    if (['POST', 'PUT', 'PATCH'].includes(request.method)) {
      try {
        const contentType = request.headers.get('content-type') ?? '';
        if (contentType.includes('application/json')) {
          const cloned = request.clone();
          const body = await cloned.json();
          if (typeof body === 'object' && body !== null) {
            const bodyResult = validateInput(body as Record<string, unknown>);
            if (!bodyResult.valid) {
              log.warn('Input validation failed', { violations: bodyResult.violations });
              return Response.json(
                { error: 'Input validation failed', violations: bodyResult.violations },
                { status: 400 },
              );
            }
          }
        }
      } catch {
        // If body parsing fails, let the handler deal with it
      }
    }

    return handler(request);
  };
}

/**
 * Wrap a handler with rate limiting.
 */
export function withRateLimiting(
  handler: RouteHandler,
  options?: { limit?: number; extractKey?: (req: Request) => string },
): RouteHandler {
  const limiter = new RateLimiter(options?.limit ? { maxRequests: options.limit } : undefined);

  return async (request: Request): Promise<Response> => {
    const key = options?.extractKey?.(request)
      ?? request.headers.get('x-forwarded-for')
      ?? request.headers.get('x-real-ip')
      ?? 'anonymous';

    const result = limiter.consume(key);
    if (!result.allowed) {
      return Response.json(
        { error: 'Rate limit exceeded', retryAfter: Math.ceil((result.retryAfterMs ?? 1000) / 1000) },
        {
          status: 429,
          headers: {
            'retry-after': String(Math.ceil((result.retryAfterMs ?? 1000) / 1000)),
            'x-ratelimit-limit': String(result.limit),
            'x-ratelimit-remaining': '0',
          },
        },
      );
    }

    const response = await handler(request);

    // Add rate limit headers
    const headers = new Headers(response.headers);
    headers.set('x-ratelimit-limit', String(result.limit));
    headers.set('x-ratelimit-remaining', String(result.remaining));

    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  };
}

/**
 * Wrap a handler with Prometheus-style metrics collection.
 */
export function withMetrics(handler: RouteHandler, routeLabel?: string): RouteHandler {
  return async (request: Request): Promise<Response> => {
    const metrics = getMetricsCollector();
    const method = request.method;
    const route = routeLabel ?? new URL(request.url).pathname;
    const startMs = performance.now();

    const response = await handler(request);

    const durationMs = Math.round(performance.now() - startMs);
    const status = String(response.status);

    metrics.incCounter(METRICS.HTTP_REQUESTS_TOTAL, { method, route, status });
    metrics.observeHistogram(METRICS.HTTP_REQUEST_DURATION_MS, durationMs, { method, route });

    return response;
  };
}

/**
 * Wrap a handler with usage metering.
 */
export function withUsageMetering(
  handler: RouteHandler,
  options?: { extractUserId?: (req: Request) => string | undefined },
): RouteHandler {
  return async (request: Request): Promise<Response> => {
    const response = await handler(request);

    const userId = options?.extractUserId?.(request) ?? 'anonymous';
    const endpoint = new URL(request.url).pathname;

    try {
      const meter = getUsageMeter();
      meter.recordApiRequest(userId, endpoint);
    } catch {
      // Best-effort metering
    }

    return response;
  };
}

/**
 * Wrap a handler with audit logging.
 */
export function withAudit(
  handler: RouteHandler,
  action: string,
): RouteHandler {
  return async (request: Request): Promise<Response> => {
    const response = await handler(request);

    try {
      const auditLog = getAuditLogger();
      const ip = request.headers.get('x-forwarded-for')
        ?? request.headers.get('x-real-ip')
        ?? '';

      auditLog.record({
        category: 'access',
        severity: 'info',
        action,
        actor: { ip },
        resource: { type: 'api', id: new URL(request.url).pathname },
        outcome: response.status < 400 ? 'success' : 'failure',
        details: {
          method: request.method,
          status: response.status,
          userAgent: request.headers.get('user-agent') ?? undefined,
        },
      });
    } catch {
      // Best-effort audit
    }

    return response;
  };
}

// ---------------------------------------------------------------------------
// Composed middleware
// ---------------------------------------------------------------------------

/**
 * Compose all infrastructure middleware into a single wrapper.
 *
 * Usage:
 *   export const GET = withInfra(myHandler, { route: '/api/v3/foo' });
 */
export function withInfra(
  handler: RouteHandler,
  options: InfraOptions = {},
): RouteHandler {
  let wrapped = handler;

  // Apply in reverse order (outermost first when called)

  // Audit (innermost — runs after handler)
  if (options.audit && options.auditAction) {
    wrapped = withAudit(wrapped, options.auditAction);
  }

  // Usage metering
  if (options.metering) {
    wrapped = withUsageMetering(wrapped);
  }

  // Input validation
  if (options.inputValidation ?? true) {
    wrapped = withInputValidation(wrapped);
  }

  // Rate limiting (disabled by default — v1Handler has its own)
  if (options.rateLimiting) {
    wrapped = withRateLimiting(wrapped, { limit: options.rateLimit ?? 60 });
  }

  // Metrics (outermost timing wrapper)
  if (options.metrics ?? true) {
    wrapped = withMetrics(wrapped, options.route);
  }

  // Tracing (very outermost — creates the span)
  if (options.tracing ?? true) {
    wrapped = withTracing(wrapped, options.route);
  }

  // Ensure bootstrap has run
  const bootstrappedHandler = async (request: Request): Promise<Response> => {
    if (!isBootstrapped()) {
      await bootstrapServer({ skipScheduler: true, skipAlerts: true });
    }
    return wrapped(request);
  };

  return bootstrappedHandler;
}

/**
 * Add standard security headers to a response.
 */
export function addSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('X-XSS-Protection', '1; mode=block');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
