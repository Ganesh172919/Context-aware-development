/**
 * Request Logger Middleware — Structured JSON request/response logging
 * with timing, status codes, and trace context.
 *
 * @module api/middleware/requestLogger
 */

import { createLogger } from '../../core/logging/logger.js';
import type { GatewayMiddleware, GatewayRequest, GatewayResponse } from '../gateway/apiGateway.js';

const log = createLogger('request-logger');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface RequestLogConfig {
  /** Log request bodies (default: false — may contain PII) */
  logBody?: boolean;
  /** Log response bodies (default: false — may be large) */
  logResponseBody?: boolean;
  /** Maximum body size to log in bytes (default: 1024) */
  maxBodyLogSize?: number;
  /** Paths to exclude from logging (e.g. health checks) */
  excludePaths?: string[];
  /** Custom field extractor for additional log context */
  extractFields?: (req: GatewayRequest) => Record<string, unknown>;
  /** Log level for successful requests (default: 'info') */
  successLevel?: 'debug' | 'info';
  /** Log slow requests threshold in ms (default: 5000) */
  slowRequestThresholdMs?: number;
}

interface RequestLogEntry {
  method: string;
  path: string;
  status: number;
  durationMs: number;
  requestId: string;
  userId?: string;
  tenantId?: string;
  apiKeyId?: string;
  ip?: string;
  userAgent?: string;
  contentLength?: string;
  slow?: boolean;
  error?: boolean;
  [key: string]: unknown;
}

// ---------------------------------------------------------------------------
// Middleware Factory
// ---------------------------------------------------------------------------

export function createRequestLoggerMiddleware(config?: RequestLogConfig): GatewayMiddleware {
  const opts: Required<RequestLogConfig> = {
    logBody: false,
    logResponseBody: false,
    maxBodyLogSize: 1024,
    excludePaths: ['/health', '/ready', '/favicon.ico'],
    extractFields: () => ({}),
    successLevel: 'info',
    slowRequestThresholdMs: 5000,
    ...config,
  };

  return async (req: GatewayRequest, next: () => Promise<GatewayResponse>) => {
    // Skip excluded paths
    if (opts.excludePaths.some((p) => req.path.startsWith(p))) {
      return next();
    }

    const start = Date.now();

    let response: GatewayResponse;
    let error: Error | undefined;

    try {
      response = await next();
    } catch (err) {
      error = err instanceof Error ? err : new Error(String(err));
      response = {
        status: 500,
        headers: { 'content-type': 'application/json' },
        body: {
          code: 'INTERNAL_ERROR',
          message: error.message,
          requestId: req.requestId,
        },
      };
    }

    const durationMs = Date.now() - start;
    const isSlow = durationMs >= opts.slowRequestThresholdMs;

    // Build log entry
    const entry: RequestLogEntry = {
      method: req.method,
      path: req.path,
      status: response.status,
      durationMs,
      requestId: req.requestId,
      ...opts.extractFields(req),
      ...(req.userId !== undefined && { userId: req.userId }),
      ...(req.tenantId !== undefined && { tenantId: req.tenantId }),
      ...(req.apiKeyId !== undefined && { apiKeyId: req.apiKeyId }),
      ...(req.ip !== undefined && { ip: req.ip }),
    };

    const userAgent = req.headers['user-agent'];
    if (typeof userAgent === 'string') entry.userAgent = userAgent;

    const contentLength = req.headers['content-length'];
    if (typeof contentLength === 'string') entry.contentLength = contentLength;

    if (isSlow) entry.slow = true;
    if (error) entry.error = true;

    // Conditionally include bodies
    if (opts.logBody && req.body) {
      const bodyStr = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
      entry.requestBody = bodyStr.length > opts.maxBodyLogSize
        ? bodyStr.slice(0, opts.maxBodyLogSize) + '...[truncated]'
        : bodyStr;
    }

    if (opts.logResponseBody && response.body) {
      const responseStr = typeof response.body === 'string' ? response.body : JSON.stringify(response.body);
      entry.responseBody = responseStr.length > opts.maxBodyLogSize
        ? responseStr.slice(0, opts.maxBodyLogSize) + '...[truncated]'
        : responseStr;
    }

    // Remove undefined values for cleaner logs
    for (const key of Object.keys(entry)) {
      if (entry[key] === undefined) delete entry[key];
    }

    // Log at appropriate level
    if (error || response.status >= 500) {
      log.error('Request failed', entry);
    } else if (response.status >= 400) {
      log.warn('Client error', entry);
    } else if (isSlow) {
      log.warn('Slow request', entry);
    } else if (opts.successLevel === 'debug') {
      log.debug('Request completed', entry);
    } else {
      log.info('Request completed', entry);
    }

    return response;
  };
}
