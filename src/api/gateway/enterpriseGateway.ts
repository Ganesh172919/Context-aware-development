/**
 * Enterprise API Gateway v2 — Full request lifecycle management.
 *
 * Composable middleware: security headers, validation, CORS, auth,
 * rate limiting, tenant resolution, error normalization, tracing.
 */

import { getAuthEngine } from '../../auth/authenticationEngine.js';
import { getRateGovernor } from '../../core/rateLimit/rateGovernor.js';
import { getObservabilityEngine } from '../../observability/observabilityEngine.js';
import { getEnterpriseSecurityModule } from '../../security/enterpriseSecurity.js';
import { getAdminPanel } from '../../admin/controlPanel.js';

export interface GwRequest {
  method: string; path: string; headers: Record<string, string>;
  body: unknown; query: Record<string, string>; params: Record<string, string>;
  ip: string; userAgent: string;
}
export interface GwResponse { status: number; body: unknown; headers: Record<string, string>; }
export interface GwContext {
  request: GwRequest; response: GwResponse;
  userId?: string; tenantId?: string; roles?: string[];
  startTime: number; traceId: string; metadata: Record<string, unknown>;
}
export type GwMiddleware = (ctx: GwContext, next: () => Promise<void>) => Promise<void>;

export class EnterpriseApiGateway {
  private stack: Array<{ name: string; fn: GwMiddleware }> = [];

  constructor() { this.initDefaults(); }

  use(name: string, fn: GwMiddleware): this { this.stack.push({ name, fn }); return this; }

  async handle(request: GwRequest): Promise<GwResponse> {
    const obs = getObservabilityEngine();
    const span = obs.startSpan('gateway.request', { tags: { method: request.method, path: request.path } });
    const ctx: GwContext = {
      request, response: { status: 200, body: null, headers: {} },
      startTime: performance.now(), traceId: span.traceId, metadata: {},
    };
    getAdminPanel().recordRequest();

    try {
      await this.run(ctx, 0);
    } catch (err) {
      getAdminPanel().recordError();
      obs.error('Gateway error', err as Error);
      ctx.response = { status: 500, body: { error: (err as Error).message }, headers: ctx.response.headers };
    }

    const dur = Math.round(performance.now() - ctx.startTime);
    obs.endSpan(span.spanId, { tags: { status: ctx.response.status, durationMs: dur } });
    ctx.response.headers['X-Request-Id'] = ctx.traceId;
    ctx.response.headers['X-Response-Time'] = `${dur}ms`;
    return ctx.response;
  }

  private async run(ctx: GwContext, i: number): Promise<void> {
    if (i >= this.stack.length) return;
    const mw = this.stack[i];
    if (mw) await mw.fn(ctx, () => this.run(ctx, i + 1));
  }

  private initDefaults(): void {
    this.use('security', async (ctx, next) => {
      Object.assign(ctx.response.headers, getEnterpriseSecurityModule().getSecurityHeaders());
      await next();
    });
    this.use('validation', async (ctx, next) => {
      const sz = typeof ctx.request.body === 'string' ? ctx.request.body.length : JSON.stringify(ctx.request.body ?? '').length;
      const v = getEnterpriseSecurityModule().validateRequest({ method: ctx.request.method, url: ctx.request.path, bodySize: sz, ip: ctx.request.ip });
      if (!v.valid) { ctx.response = { status: 403, body: { error: v.reason }, headers: ctx.response.headers }; return; }
      await next();
    });
    this.use('cors', async (ctx, next) => {
      if (ctx.request.method === 'OPTIONS') { ctx.response = { status: 204, body: null, headers: { ...ctx.response.headers, 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE', 'Access-Control-Allow-Headers': 'Content-Type,Authorization' } }; return; }
      ctx.response.headers['Access-Control-Allow-Origin'] = '*';
      await next();
    });
    this.use('auth', async (ctx, next) => {
      const h = ctx.request.headers['authorization'] ?? ctx.request.headers['Authorization'];
      if (h?.startsWith('Bearer ')) {
        const r = getAuthEngine().validateAccessToken(h.slice(7));
        if (r.valid) {
          if (r.userId) ctx.userId = r.userId;
          if (r.tenantId) ctx.tenantId = r.tenantId;
          if (r.roles) ctx.roles = r.roles;
        }
      }
      if (!ctx.tenantId && ctx.request.headers['x-tenant-id']) {
        ctx.tenantId = ctx.request.headers['x-tenant-id'];
      }
      await next();
    });
    this.use('rate-limit', async (ctx, next) => {
      if (ctx.tenantId) { const r = getRateGovernor().consume(ctx.tenantId, 'api-global'); if (!r.allowed) { ctx.response = { status: 429, body: { error: 'Rate limit exceeded' }, headers: { ...ctx.response.headers, ...r.headers } }; return; } Object.assign(ctx.response.headers, r.headers); }
      await next();
    });
    this.use('errors', async (ctx, next) => {
      try { await next(); } catch (err) { ctx.response = { status: 500, body: { error: (err as Error).message, requestId: ctx.traceId }, headers: ctx.response.headers }; }
    });
  }
}

let gw: EnterpriseApiGateway | null = null;
export function getEnterpriseGateway(): EnterpriseApiGateway {
  if (!gw) gw = new EnterpriseApiGateway();
  return gw;
}
