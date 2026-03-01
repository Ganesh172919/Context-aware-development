/**
 * Request Validator — Schema-based API request validation using Zod.
 *
 * Validates:
 *   - Request body (JSON payload)
 *   - Query parameters
 *   - Path parameters
 *   - Request headers
 *   - Content-Type negotiation
 *
 * Features:
 *   - Per-endpoint schema registry
 *   - Detailed error messages with field paths
 *   - Request size limits
 *   - JSON parse error handling
 *   - Schema caching for performance
 *
 * Usage:
 *   const validator = new RequestValidator();
 *   validator.register('/api/v1/generate', GenerateRequestSchema);
 *   const result = validator.validate('/api/v1/generate', body);
 */

import { z, type ZodType, type ZodIssue } from 'zod';
import { createLogger } from '../core/logging/logger.js';

const log = createLogger('request-validator');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ValidationResult<T = unknown> {
  valid: boolean;
  data?: T;
  errors: ValidationFieldError[];
}

export interface ValidationFieldError {
  field: string;
  code: string;
  message: string;
  expected?: string;
  received?: string;
  suggestion?: string;
}

export interface EndpointSchema {
  body?: ZodType;
  query?: ZodType;
  params?: ZodType;
  headers?: ZodType;
}

export interface RequestValidatorConfig {
  /** Maximum request body size in bytes. Default: 1MB. */
  maxBodySize?: number;
  /** Maximum JSON parse depth. Default: 20. */
  maxJsonDepth?: number;
  /** Allowed content types. Default: ['application/json']. */
  allowedContentTypes?: string[];
  /** Whether to strip unknown fields from validated data. Default: true. */
  stripUnknown?: boolean;
}

// ---------------------------------------------------------------------------
// Common validation schemas
// ---------------------------------------------------------------------------

/** UUID v4 pattern. */
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const CommonSchemas = {
  /** Standard pagination query parameters. */
  pagination: z.object({
    page: z.coerce.number().int().min(1).default(1),
    per_page: z.coerce.number().int().min(1).max(100).default(20),
    sort_by: z.string().optional(),
    sort_order: z.enum(['asc', 'desc']).default('desc'),
  }),

  /** UUID path parameter. */
  idParam: z.object({
    id: z.string().regex(UUID_REGEX, 'Must be a valid UUID v4'),
  }),

  /** Common search query. */
  search: z.object({
    q: z.string().min(1).max(500),
    page: z.coerce.number().int().min(1).default(1),
    per_page: z.coerce.number().int().min(1).max(100).default(20),
  }),

  /** Common API key header. */
  apiKeyHeader: z.object({
    'x-api-key': z.string().min(1, 'API key is required'),
  }),

  /** Authorization bearer header. */
  bearerHeader: z.object({
    authorization: z.string().regex(/^Bearer\s+\S+$/, 'Must be: Bearer <token>'),
  }),
};

// ---------------------------------------------------------------------------
// Request Validator implementation
// ---------------------------------------------------------------------------

const DEFAULT_CONFIG: Required<RequestValidatorConfig> = {
  maxBodySize: 1_048_576, // 1 MB
  maxJsonDepth: 20,
  allowedContentTypes: ['application/json'],
  stripUnknown: true,
};

export class RequestValidator {
  private readonly config: Required<RequestValidatorConfig>;
  private readonly schemas = new Map<string, EndpointSchema>();
  private totalValidations = 0;
  private totalPassed = 0;
  private totalFailed = 0;

  constructor(config?: RequestValidatorConfig) {
    this.config = {
      maxBodySize: config?.maxBodySize ?? DEFAULT_CONFIG.maxBodySize,
      maxJsonDepth: config?.maxJsonDepth ?? DEFAULT_CONFIG.maxJsonDepth,
      allowedContentTypes: config?.allowedContentTypes ?? DEFAULT_CONFIG.allowedContentTypes,
      stripUnknown: config?.stripUnknown ?? DEFAULT_CONFIG.stripUnknown,
    };

    log.info('Request validator initialized', {
      maxBodySize: this.config.maxBodySize,
      allowedContentTypes: this.config.allowedContentTypes,
    });
  }

  // -------------------------------------------------------------------------
  // Schema registration
  // -------------------------------------------------------------------------

  /**
   * Register a validation schema for an endpoint.
   */
  register(endpoint: string, schema: EndpointSchema): void {
    this.schemas.set(endpoint, schema);
    log.debug('Schema registered', { endpoint });
  }

  /**
   * Register multiple endpoint schemas at once.
   */
  registerAll(schemas: Record<string, EndpointSchema>): void {
    for (const [endpoint, schema] of Object.entries(schemas)) {
      this.register(endpoint, schema);
    }
  }

  /**
   * Check if a schema is registered for an endpoint.
   */
  hasSchema(endpoint: string): boolean {
    return this.schemas.has(endpoint);
  }

  // -------------------------------------------------------------------------
  // Validation
  // -------------------------------------------------------------------------

  /**
   * Validate a request body against the registered schema.
   */
  validateBody<T = unknown>(endpoint: string, body: unknown): ValidationResult<T> {
    this.totalValidations++;
    const schema = this.schemas.get(endpoint);

    if (!schema?.body) {
      // No body schema — pass through
      this.totalPassed++;
      return { valid: true, data: body as T, errors: [] };
    }

    return this.runValidation<T>(schema.body, body, 'body');
  }

  /**
   * Validate query parameters against the registered schema.
   */
  validateQuery<T = unknown>(endpoint: string, query: Record<string, unknown>): ValidationResult<T> {
    this.totalValidations++;
    const schema = this.schemas.get(endpoint);

    if (!schema?.query) {
      this.totalPassed++;
      return { valid: true, data: query as T, errors: [] };
    }

    return this.runValidation<T>(schema.query, query, 'query');
  }

  /**
   * Validate path parameters against the registered schema.
   */
  validateParams<T = unknown>(endpoint: string, params: Record<string, unknown>): ValidationResult<T> {
    this.totalValidations++;
    const schema = this.schemas.get(endpoint);

    if (!schema?.params) {
      this.totalPassed++;
      return { valid: true, data: params as T, errors: [] };
    }

    return this.runValidation<T>(schema.params, params, 'params');
  }

  /**
   * Validate request headers against the registered schema.
   */
  validateHeaders<T = unknown>(endpoint: string, headers: Record<string, unknown>): ValidationResult<T> {
    this.totalValidations++;
    const schema = this.schemas.get(endpoint);

    if (!schema?.headers) {
      this.totalPassed++;
      return { valid: true, data: headers as T, errors: [] };
    }

    // Lowercase all header keys for case-insensitive matching
    const normalized: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(headers)) {
      normalized[key.toLowerCase()] = value;
    }

    return this.runValidation<T>(schema.headers, normalized, 'headers');
  }

  /**
   * Validate a complete request (body + query + params + headers).
   */
  validateRequest(
    endpoint: string,
    request: {
      body?: unknown;
      query?: Record<string, unknown>;
      params?: Record<string, unknown>;
      headers?: Record<string, unknown>;
    },
  ): {
    valid: boolean;
    body?: unknown;
    query?: unknown;
    params?: unknown;
    headers?: unknown;
    errors: ValidationFieldError[];
  } {
    const allErrors: ValidationFieldError[] = [];

    const bodyResult = request.body !== undefined
      ? this.validateBody(endpoint, request.body)
      : { valid: true, data: undefined, errors: [] };
    allErrors.push(...bodyResult.errors);

    const queryResult = request.query
      ? this.validateQuery(endpoint, request.query)
      : { valid: true, data: undefined, errors: [] };
    allErrors.push(...queryResult.errors);

    const paramsResult = request.params
      ? this.validateParams(endpoint, request.params)
      : { valid: true, data: undefined, errors: [] };
    allErrors.push(...paramsResult.errors);

    const headersResult = request.headers
      ? this.validateHeaders(endpoint, request.headers)
      : { valid: true, data: undefined, errors: [] };
    allErrors.push(...headersResult.errors);

    return {
      valid: allErrors.length === 0,
      body: bodyResult.data,
      query: queryResult.data,
      params: paramsResult.data,
      headers: headersResult.data,
      errors: allErrors,
    };
  }

  // -------------------------------------------------------------------------
  // Content-Type validation
  // -------------------------------------------------------------------------

  /**
   * Validate the Content-Type header.
   */
  validateContentType(contentType: string | undefined): ValidationResult<string> {
    if (!contentType) {
      return {
        valid: false,
        errors: [{
          field: 'Content-Type',
          code: 'MISSING_CONTENT_TYPE',
          message: 'Content-Type header is required',
          expected: this.config.allowedContentTypes.join(', '),
          suggestion: 'Add Content-Type: application/json header',
        }],
      };
    }

    // Extract mime type (strip charset, boundary, etc.)
    const mimeType = contentType.split(';')[0]!.trim().toLowerCase();

    if (!this.config.allowedContentTypes.includes(mimeType)) {
      return {
        valid: false,
        errors: [{
          field: 'Content-Type',
          code: 'UNSUPPORTED_CONTENT_TYPE',
          message: `Unsupported Content-Type: ${mimeType}`,
          expected: this.config.allowedContentTypes.join(', '),
          received: mimeType,
        }],
      };
    }

    return { valid: true, data: mimeType, errors: [] };
  }

  /**
   * Validate request body size.
   */
  validateBodySize(sizeBytes: number): ValidationResult<number> {
    if (sizeBytes > this.config.maxBodySize) {
      return {
        valid: false,
        errors: [{
          field: 'body',
          code: 'BODY_TOO_LARGE',
          message: `Request body exceeds maximum size of ${this.config.maxBodySize} bytes`,
          expected: `<= ${this.config.maxBodySize}`,
          received: String(sizeBytes),
        }],
      };
    }

    return { valid: true, data: sizeBytes, errors: [] };
  }

  /**
   * Safely parse JSON with depth and size limits.
   */
  parseJson(raw: string): ValidationResult<unknown> {
    // Size check
    const sizeResult = this.validateBodySize(Buffer.byteLength(raw, 'utf-8'));
    if (!sizeResult.valid) return sizeResult;

    // Depth check via heuristic (count max nesting of { and [)
    let depth = 0;
    let maxDepth = 0;
    for (const char of raw) {
      if (char === '{' || char === '[') {
        depth++;
        if (depth > maxDepth) maxDepth = depth;
      } else if (char === '}' || char === ']') {
        depth--;
      }
    }

    if (maxDepth > this.config.maxJsonDepth) {
      return {
        valid: false,
        errors: [{
          field: 'body',
          code: 'JSON_TOO_DEEP',
          message: `JSON nesting depth ${maxDepth} exceeds maximum of ${this.config.maxJsonDepth}`,
        }],
      };
    }

    try {
      const data = JSON.parse(raw);
      return { valid: true, data, errors: [] };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Invalid JSON';
      return {
        valid: false,
        errors: [{
          field: 'body',
          code: 'INVALID_JSON',
          message: `Failed to parse JSON: ${message}`,
          suggestion: 'Ensure the request body is valid JSON',
        }],
      };
    }
  }

  // -------------------------------------------------------------------------
  // Metrics
  // -------------------------------------------------------------------------

  /**
   * Get validation metrics.
   */
  getMetrics(): {
    totalValidations: number;
    totalPassed: number;
    totalFailed: number;
    passRate: number;
    registeredSchemas: number;
  } {
    return {
      totalValidations: this.totalValidations,
      totalPassed: this.totalPassed,
      totalFailed: this.totalFailed,
      passRate: this.totalValidations > 0
        ? this.totalPassed / this.totalValidations
        : 1,
      registeredSchemas: this.schemas.size,
    };
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  private runValidation<T>(schema: ZodType, data: unknown, source: string): ValidationResult<T> {
    const result = schema.safeParse(data);

    if (result.success) {
      this.totalPassed++;
      return { valid: true, data: result.data as T, errors: [] };
    }

    this.totalFailed++;
    const errors = this.zodIssuesToFieldErrors(result.error.issues, source);

    log.debug('Validation failed', {
      source,
      errorCount: errors.length,
    });

    return { valid: false, errors };
  }

  private zodIssuesToFieldErrors(issues: ZodIssue[], source: string): ValidationFieldError[] {
    return issues.map((issue) => {
      const fieldPath = issue.path.length > 0
        ? `${source}.${issue.path.join('.')}`
        : source;

      const error: ValidationFieldError = {
        field: fieldPath,
        code: issue.code,
        message: issue.message,
      };

      if ('expected' in issue && issue.expected !== undefined) error.expected = String(issue.expected);
      if ('received' in issue && issue.received !== undefined) error.received = String(issue.received);

      return error;
    });
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: RequestValidator | null = null;

export function getRequestValidator(config?: RequestValidatorConfig): RequestValidator {
  if (!_instance) {
    _instance = new RequestValidator(config);
  }
  return _instance;
}

export function resetRequestValidator(): void {
  _instance = null;
}
