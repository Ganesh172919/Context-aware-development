/**
 * Response Formatter — Standardized API response envelopes.
 *
 * Provides a consistent structure for all API responses:
 *   - Success envelope with `data`, `meta`, and optional `pagination`
 *   - Error envelope with `error` code, message, details, and request ID
 *   - HTTP status helpers
 *   - Content negotiation (JSON, streaming)
 *
 * Every response includes:
 *   - `requestId` for tracing
 *   - `timestamp` for auditing
 *   - `version` for API versioning
 *
 * Usage:
 *   const formatter = new ResponseFormatter('v1');
 *   const envelope = formatter.success(data, { page: 1, total: 42 });
 */

import { randomUUID } from 'node:crypto';
import { createLogger } from '../core/logging/logger.js';

const log = createLogger('response-formatter');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface PaginationMeta {
  page: number;
  perPage: number;
  total: number;
  totalPages: number;
  hasNext: boolean;
  hasPrev: boolean;
}

export interface ResponseMeta {
  requestId: string;
  timestamp: string;
  version: string;
  durationMs?: number;
  deprecation?: string;
  pagination?: PaginationMeta;
}

export interface SuccessEnvelope<T = unknown> {
  success: true;
  data: T;
  meta: ResponseMeta;
}

export interface ErrorDetail {
  field?: string;
  code: string;
  message: string;
  suggestion?: string;
}

export interface ErrorEnvelope {
  success: false;
  error: {
    code: string;
    message: string;
    details: ErrorDetail[];
    retryable: boolean;
    documentationUrl?: string;
  };
  meta: ResponseMeta;
}

export type ApiEnvelope<T = unknown> = SuccessEnvelope<T> | ErrorEnvelope;

// ---------------------------------------------------------------------------
// Well-known error codes
// ---------------------------------------------------------------------------

export const ErrorCodes = {
  // 400 family
  BAD_REQUEST: 'BAD_REQUEST',
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  MISSING_PARAMETER: 'MISSING_PARAMETER',
  INVALID_JSON: 'INVALID_JSON',

  // 401/403
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  INVALID_TOKEN: 'INVALID_TOKEN',
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',
  INSUFFICIENT_PERMISSIONS: 'INSUFFICIENT_PERMISSIONS',

  // 404
  NOT_FOUND: 'NOT_FOUND',
  RESOURCE_NOT_FOUND: 'RESOURCE_NOT_FOUND',
  ROUTE_NOT_FOUND: 'ROUTE_NOT_FOUND',

  // 409
  CONFLICT: 'CONFLICT',
  DUPLICATE_RESOURCE: 'DUPLICATE_RESOURCE',

  // 429
  RATE_LIMITED: 'RATE_LIMITED',
  QUOTA_EXCEEDED: 'QUOTA_EXCEEDED',

  // 500 family
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE',
  UPSTREAM_ERROR: 'UPSTREAM_ERROR',
  TIMEOUT: 'TIMEOUT',
  CIRCUIT_OPEN: 'CIRCUIT_OPEN'
} as const;

export type ErrorCode = (typeof ErrorCodes)[keyof typeof ErrorCodes];

// ---------------------------------------------------------------------------
// Error → HTTP status mapping
// ---------------------------------------------------------------------------

const ERROR_STATUS_MAP: Record<string, number> = {
  [ErrorCodes.BAD_REQUEST]: 400,
  [ErrorCodes.VALIDATION_FAILED]: 400,
  [ErrorCodes.MISSING_PARAMETER]: 400,
  [ErrorCodes.INVALID_JSON]: 400,

  [ErrorCodes.UNAUTHORIZED]: 401,
  [ErrorCodes.INVALID_TOKEN]: 401,
  [ErrorCodes.TOKEN_EXPIRED]: 401,

  [ErrorCodes.FORBIDDEN]: 403,
  [ErrorCodes.INSUFFICIENT_PERMISSIONS]: 403,

  [ErrorCodes.NOT_FOUND]: 404,
  [ErrorCodes.RESOURCE_NOT_FOUND]: 404,
  [ErrorCodes.ROUTE_NOT_FOUND]: 404,

  [ErrorCodes.CONFLICT]: 409,
  [ErrorCodes.DUPLICATE_RESOURCE]: 409,

  [ErrorCodes.RATE_LIMITED]: 429,
  [ErrorCodes.QUOTA_EXCEEDED]: 429,

  [ErrorCodes.INTERNAL_ERROR]: 500,
  [ErrorCodes.SERVICE_UNAVAILABLE]: 503,
  [ErrorCodes.UPSTREAM_ERROR]: 502,
  [ErrorCodes.TIMEOUT]: 504,
  [ErrorCodes.CIRCUIT_OPEN]: 503
};

const RETRYABLE_CODES = new Set<string>([
  ErrorCodes.RATE_LIMITED,
  ErrorCodes.SERVICE_UNAVAILABLE,
  ErrorCodes.UPSTREAM_ERROR,
  ErrorCodes.TIMEOUT,
  ErrorCodes.CIRCUIT_OPEN
]);

// ---------------------------------------------------------------------------
// Response Formatter
// ---------------------------------------------------------------------------

export interface ResponseFormatterConfig {
  /** API version string (e.g., 'v1'). */
  version?: string;
  /** Base URL for documentation links. */
  docsBaseUrl?: string;
  /** Whether to include stack traces in error responses. Default: false. */
  includeStackTraces?: boolean;
}

export class ResponseFormatter {
  private readonly version: string;
  private readonly docsBaseUrl: string;
  private readonly includeStackTraces: boolean;

  constructor(config?: ResponseFormatterConfig) {
    this.version = config?.version ?? 'v1';
    this.docsBaseUrl = config?.docsBaseUrl ?? 'https://docs.contextos.dev/errors';
    this.includeStackTraces = config?.includeStackTraces ?? false;
  }

  // -------------------------------------------------------------------------
  // Success responses
  // -------------------------------------------------------------------------

  /**
   * Create a success response envelope.
   */
  success<T>(
    data: T,
    options?: {
      requestId?: string;
      durationMs?: number;
      pagination?: PaginationMeta;
      deprecation?: string;
    }
  ): SuccessEnvelope<T> {
    const requestId = options?.requestId ?? randomUUID();
    log.debug('Success response', { requestId, version: this.version });

    const meta: ResponseMeta = {
      requestId,
      timestamp: new Date().toISOString(),
      version: this.version,
    };
    if (options?.durationMs !== undefined) meta.durationMs = options.durationMs;
    if (options?.deprecation !== undefined) meta.deprecation = options.deprecation;
    if (options?.pagination !== undefined) meta.pagination = options.pagination;

    return {
      success: true,
      data,
      meta,
    };
  }

  /**
   * Create paginated success response.
   */
  paginated<T>(
    data: T[],
    page: number,
    perPage: number,
    total: number,
    options?: { requestId?: string; durationMs?: number }
  ): SuccessEnvelope<T[]> {
    const totalPages = Math.ceil(total / perPage);

    return this.success(data, {
      ...options,
      pagination: {
        page,
        perPage,
        total,
        totalPages,
        hasNext: page < totalPages,
        hasPrev: page > 1
      }
    });
  }

  // -------------------------------------------------------------------------
  // Error responses
  // -------------------------------------------------------------------------

  /**
   * Create an error response envelope.
   */
  error(
    code: ErrorCode | string,
    message: string,
    options?: {
      requestId?: string;
      durationMs?: number;
      details?: ErrorDetail[];
      retryable?: boolean;
      cause?: Error;
    }
  ): { envelope: ErrorEnvelope; httpStatus: number } {
    const requestId = options?.requestId ?? randomUUID();
    const httpStatus = ERROR_STATUS_MAP[code] ?? 500;
    const retryable = options?.retryable ?? RETRYABLE_CODES.has(code);

    log.debug('Error response', {
      requestId,
      code,
      httpStatus,
      retryable
    });

    const details = options?.details ?? [];

    // Add stack trace detail if enabled and error is available
    if (this.includeStackTraces && options?.cause?.stack) {
      details.push({
        code: 'STACK_TRACE',
        message: options.cause.stack
      });
    }

    const envelope: ErrorEnvelope = {
      success: false,
      error: {
        code,
        message,
        details,
        retryable,
        documentationUrl: `${this.docsBaseUrl}/${code}`
      },
      meta: (() => {
        const meta: ResponseMeta = {
          requestId,
          timestamp: new Date().toISOString(),
          version: this.version,
        };
        if (options?.durationMs !== undefined) meta.durationMs = options.durationMs;
        return meta;
      })()
    };

    return { envelope, httpStatus };
  }

  /**
   * Create a validation error response from multiple field errors.
   */
  validationError(
    fieldErrors: Array<{ field: string; message: string; suggestion?: string }>,
    options?: { requestId?: string }
  ): { envelope: ErrorEnvelope; httpStatus: number } {
    const details: ErrorDetail[] = fieldErrors.map((fe) => {
      const detail: ErrorDetail = {
        field: fe.field,
        code: ErrorCodes.VALIDATION_FAILED,
        message: fe.message,
      };
      if (fe.suggestion !== undefined) detail.suggestion = fe.suggestion;
      return detail;
    });

    const errorOptions: { details: ErrorDetail[]; requestId?: string } = { details };
    if (options?.requestId !== undefined) errorOptions.requestId = options.requestId;

    return this.error(
      ErrorCodes.VALIDATION_FAILED,
      `Validation failed: ${fieldErrors.length} field(s) have errors`,
      errorOptions
    );
  }

  /**
   * Create a rate limit error with retry-after info.
   */
  rateLimitError(
    retryAfterMs: number,
    options?: { requestId?: string; limit?: number; remaining?: number }
  ): {
    envelope: ErrorEnvelope;
    httpStatus: number;
    headers: Record<string, string>;
  } {
    const retryAfterSec = Math.ceil(retryAfterMs / 1000);

    const { envelope, httpStatus } = this.error(
      ErrorCodes.RATE_LIMITED,
      `Rate limit exceeded. Retry after ${retryAfterSec} seconds.`,
      (() => {
        const errorOptions: { requestId?: string; retryable: boolean } = { retryable: true };
        if (options?.requestId !== undefined) errorOptions.requestId = options.requestId;
        return errorOptions;
      })()
    );

    const headers: Record<string, string> = {
      'Retry-After': String(retryAfterSec)
    };

    if (options?.limit !== undefined) {
      headers['X-RateLimit-Limit'] = String(options.limit);
    }
    if (options?.remaining !== undefined) {
      headers['X-RateLimit-Remaining'] = String(options.remaining);
    }

    return { envelope, httpStatus, headers };
  }

  // -------------------------------------------------------------------------
  // HTTP status helpers
  // -------------------------------------------------------------------------

  /**
   * Get the HTTP status code for error code.
   */
  httpStatusForCode(code: string): number {
    return ERROR_STATUS_MAP[code] ?? 500;
  }

  /**
   * Check if an error code indicates a retryable condition.
   */
  isRetryable(code: string): boolean {
    return RETRYABLE_CODES.has(code);
  }

  /**
   * Get the API version this formatter targets.
   */
  getVersion(): string {
    return this.version;
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: ResponseFormatter | null = null;

export function getResponseFormatter(config?: ResponseFormatterConfig): ResponseFormatter {
  if (!_instance) {
    _instance = new ResponseFormatter(config);
  }
  return _instance;
}

export function resetResponseFormatter(): void {
  _instance = null;
}
