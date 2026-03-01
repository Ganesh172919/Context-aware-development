import type { SupabaseClient } from '@supabase/supabase-js';
import { createAdminClient } from '../supabase/admin';
import { logEvent } from '../obs/logger';
import { resolveRequestContext } from './requestContext';
import { requireApiAuth, type ApiAuthContext } from './auth';
import { type Entitlements } from './entitlements';
import { checkMonthlyRequests, checkRateLimit, incrementHourlyUsage } from './metering';
import { resolveEntitlementsCached } from '@/lib/domain/billing/entitlementsCache';

import { getTracer } from '@/lib/obs/tracing';
import { getMetricsCollector, METRICS } from '@/lib/obs/metricsCollector';

export type ApiV1PublicContext = {
  request: Request;
  requestId: string;
  ip: string | null;
  userAgent: string | null;
  admin: SupabaseClient;
  now: Date;
};

export type ApiV1AuthedContext = ApiV1PublicContext & {
  auth: ApiAuthContext;
  entitlements: Entitlements;
};

type HandlerOptions = {
  endpoint: string;
  auth?: boolean;
  allowSessionAuth?: boolean;
  rateLimit?: boolean;
  monthlyLimit?: boolean;
  meter?: boolean;
};

function errorStatusForMessage(message: string): number {
  const normalized = message.trim().toLowerCase();
  if (normalized === 'unauthorized') return 401;
  if (normalized.startsWith('missing authorization')) return 401;
  if (normalized.startsWith('invalid request')) return 400;
  if (normalized.startsWith('forbidden')) return 403;
  return 500;
}

function requiredScopeForMethod(method: string): 'read' | 'write' | null {
  const upper = method.trim().toUpperCase();
  if (upper === 'GET' || upper === 'HEAD') return 'read';
  if (upper === 'OPTIONS') return null;
  return 'write';
}

export async function handleApiV1(
  request: Request,
  options: HandlerOptions & {
    auth: false;
    rateLimit?: false;
    monthlyLimit?: false;
    meter?: boolean;
  },
  handler: (ctx: ApiV1PublicContext) => Promise<Response>
): Promise<Response>;
export async function handleApiV1(
  request: Request,
  options: HandlerOptions,
  handler: (ctx: ApiV1AuthedContext) => Promise<Response>
): Promise<Response>;
export async function handleApiV1(
  request: Request,
  options: HandlerOptions,
  handler:
    | ((ctx: ApiV1PublicContext) => Promise<Response>)
    | ((ctx: ApiV1AuthedContext) => Promise<Response>)
): Promise<Response> {
  const startedAt = Date.now();
  const req = resolveRequestContext(request);
  const now = new Date();
  const admin = createAdminClient();
  const tracer = getTracer();
  const metrics = getMetricsCollector();
  const span = tracer.startSpan(`API ${options.endpoint}`);
  span.setAttributes({
    'http.method': request.method,
    'http.endpoint': options.endpoint,
    'http.request_id': req.requestId,
  });

  const baseLog = {
    request_id: req.requestId,
    endpoint: options.endpoint,
    ip: req.ip,
    user_agent: req.userAgent
  };

  logEvent('info', 'api_request_start', baseLog);

  let auth: ApiAuthContext | undefined;
  let entitlements: Entitlements | undefined;
  let statusCode = 500;

  const addHeaders = (response: Response): Response => {
    const headers = new Headers(response.headers);
    headers.set('x-request-id', req.requestId);
    headers.set('x-trace-id', span.traceId);
    headers.set('X-Content-Type-Options', 'nosniff');
    return new Response(response.body, { status: response.status, headers });
  };

  try {
    const requiresAuth = options.auth ?? true;
    if (!requiresAuth) {
      const res = await (handler as (ctx: ApiV1PublicContext) => Promise<Response>)({
        request,
        requestId: req.requestId,
        ip: req.ip,
        userAgent: req.userAgent,
        admin,
        now
      });
      statusCode = res.status;
      return addHeaders(res);
    }

    auth = await requireApiAuth(request, {
      admin,
      requestId: req.requestId,
      allowSessionAuth: options.allowSessionAuth ?? false
    });
    entitlements = await resolveEntitlementsCached(admin, auth.orgId, {
      plan: auth.plan,
      planStatus: auth.planStatus
    });

    const requiredScope = requiredScopeForMethod(request.method);
    if (requiredScope) {
      const scopes = new Set((auth.scopes ?? []).map((s) => s.toLowerCase()));
      if (!scopes.has(requiredScope)) {
        statusCode = 403;
        const response = Response.json(
          {
            error: `Forbidden: missing required scope "${requiredScope}".`,
            request_id: req.requestId
          },
          { status: 403 }
        );
        if (options.meter ?? true) {
          await incrementHourlyUsage({
            admin,
            orgId: auth.orgId,
            apiKeyId: auth.apiKeyId,
            endpoint: options.endpoint,
            statusCode: 403,
            now
          });
        }
        return addHeaders(response);
      }
    }

    const rateLimitEnabled = options.rateLimit ?? true;
    if (rateLimitEnabled) {
      const scope = `api_key:${auth.apiKeyId}`;
      const limit = entitlements.limits.apiRpm;
      const rl = await checkRateLimit({ admin, scope, limit, now });
      if (!rl.allowed) {
        statusCode = 429;
        const response = Response.json(
          {
            error: `Rate limit exceeded (limit=${limit} rpm).`,
            request_id: req.requestId
          },
          {
            status: 429,
            headers: {
              'retry-after': '60'
            }
          }
        );
        if (options.meter ?? true) {
          await incrementHourlyUsage({
            admin,
            orgId: auth.orgId,
            apiKeyId: auth.apiKeyId,
            endpoint: options.endpoint,
            statusCode: 429,
            now
          });
        }
        return addHeaders(response);
      }
    }

    const monthlyEnabled = options.monthlyLimit ?? true;
    if (monthlyEnabled) {
      const limit = entitlements.limits.apiMonthlyRequests;
      const monthly = await checkMonthlyRequests({ admin, orgId: auth.orgId, limit, now });
      if (!monthly.allowed) {
        statusCode = 402;
        const response = Response.json(
          {
            error: `Monthly API request limit reached for plan=${entitlements.plan} (limit=${limit}).`,
            request_id: req.requestId
          },
          { status: 402 }
        );
        if (options.meter ?? true) {
          await incrementHourlyUsage({
            admin,
            orgId: auth.orgId,
            apiKeyId: auth.apiKeyId,
            endpoint: options.endpoint,
            statusCode: 402,
            now
          });
        }
        return addHeaders(response);
      }
    }

    const response = await (handler as (ctx: ApiV1AuthedContext) => Promise<Response>)({
      request,
      requestId: req.requestId,
      ip: req.ip,
      userAgent: req.userAgent,
      admin,
      now,
      auth,
      entitlements
    });
    statusCode = response.status;

    if (options.meter ?? true) {
      await incrementHourlyUsage({
        admin,
        orgId: auth.orgId,
        apiKeyId: auth.apiKeyId,
        endpoint: options.endpoint,
        statusCode: response.status,
        now
      });
    }

    return addHeaders(response);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    statusCode = errorStatusForMessage(message);
    const response = Response.json(
      { error: message, request_id: req.requestId },
      { status: statusCode }
    );

    if (options.meter ?? true) {
      if (auth) {
        await incrementHourlyUsage({
          admin,
          orgId: auth.orgId,
          apiKeyId: auth.apiKeyId,
          endpoint: options.endpoint,
          statusCode,
          now
        });
      }
    }

    return addHeaders(response);
  } finally {
    const elapsedMs = Date.now() - startedAt;

    // Record metrics
    metrics.incCounter(METRICS.HTTP_REQUESTS_TOTAL, {
      method: request.method,
      route: options.endpoint,
      status: String(statusCode),
    });
    metrics.observeHistogram(METRICS.HTTP_REQUEST_DURATION_MS, elapsedMs, {
      method: request.method,
      route: options.endpoint,
    });

    // End tracing span
    span.setAttribute('http.status_code', statusCode);
    if (statusCode >= 400) span.setStatus('error');
    else span.setStatus('ok');
    tracer.endSpan(span);

    logEvent('info', 'api_request_end', {
      ...baseLog,
      status_code: statusCode,
      elapsed_ms: elapsedMs,
      trace_id: span.traceId,
      ...(auth ? { org_id: auth.orgId, api_key_id: auth.apiKeyId, plan: auth.plan } : {})
    });
  }
}
