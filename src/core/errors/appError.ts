/**
 * Application Error Hierarchy
 *
 * Structured error classes that carry:
 *  - Error code (machine-readable, stable across versions)
 *  - HTTP status code (for API responses)
 *  - User-facing message (safe to display)
 *  - Internal details (for logging, not exposed to users)
 *  - Cause chaining (for root-cause debugging)
 *
 * Hierarchy:
 *   AppError
 *   ├── ValidationError     (400)
 *   ├── AuthError            (401/403)
 *   ├── NotFoundError        (404)
 *   ├── RateLimitError       (429)
 *   ├── BillingError         (402/403)
 *   ├── AgentError           (500/408)
 *   ├── PluginError          (500)
 *   ├── ConfigError          (500)
 *   └── InternalError        (500)
 */

// ---------------------------------------------------------------------------
// Error codes registry
// ---------------------------------------------------------------------------

export const ErrorCode = {
  // Validation (1xxx)
  VALIDATION_FAILED: 'CAD-1000',
  SCHEMA_VIOLATION: 'CAD-1001',
  INVALID_INPUT: 'CAD-1002',
  MISSING_REQUIRED_FIELD: 'CAD-1003',
  CONSTRAINT_VIOLATION: 'CAD-1004',

  // Auth (2xxx)
  UNAUTHORIZED: 'CAD-2000',
  FORBIDDEN: 'CAD-2001',
  INVALID_API_KEY: 'CAD-2002',
  SESSION_EXPIRED: 'CAD-2003',
  ACCOUNT_LOCKED: 'CAD-2004',
  INSUFFICIENT_PERMISSIONS: 'CAD-2005',

  // Not found (3xxx)
  RESOURCE_NOT_FOUND: 'CAD-3000',
  CONTEXT_UNIT_NOT_FOUND: 'CAD-3001',
  PROJECT_NOT_FOUND: 'CAD-3002',
  PLUGIN_NOT_FOUND: 'CAD-3003',
  RUN_NOT_FOUND: 'CAD-3004',

  // Rate limiting (4xxx)
  RATE_LIMIT_EXCEEDED: 'CAD-4000',
  QUOTA_EXCEEDED: 'CAD-4001',
  CONCURRENT_LIMIT: 'CAD-4002',

  // Billing (5xxx)
  PAYMENT_REQUIRED: 'CAD-5000',
  TIER_UPGRADE_REQUIRED: 'CAD-5001',
  USAGE_LIMIT_REACHED: 'CAD-5002',
  SUBSCRIPTION_INACTIVE: 'CAD-5003',
  FEATURE_NOT_AVAILABLE: 'CAD-5004',

  // Agent (6xxx)
  AGENT_FAILED: 'CAD-6000',
  AGENT_TIMEOUT: 'CAD-6001',
  AGENT_MAX_STEPS: 'CAD-6002',
  AGENT_REPAIR_EXHAUSTED: 'CAD-6003',
  AGENT_UNSAFE_ACTION: 'CAD-6004',
  AGENT_HALLUCINATION: 'CAD-6005',
  LLM_PROVIDER_ERROR: 'CAD-6006',
  TOKEN_BUDGET_EXCEEDED: 'CAD-6007',

  // Plugin (7xxx)
  PLUGIN_LOAD_FAILED: 'CAD-7000',
  PLUGIN_EXECUTION_ERROR: 'CAD-7001',
  PLUGIN_TIMEOUT: 'CAD-7002',
  PLUGIN_SANDBOX_VIOLATION: 'CAD-7003',
  PLUGIN_MANIFEST_INVALID: 'CAD-7004',

  // Config (8xxx)
  CONFIG_INVALID: 'CAD-8000',
  CONFIG_FILE_NOT_FOUND: 'CAD-8001',
  CONFIG_PARSE_ERROR: 'CAD-8002',

  // Internal (9xxx)
  INTERNAL_ERROR: 'CAD-9000',
  DATABASE_ERROR: 'CAD-9001',
  FILE_SYSTEM_ERROR: 'CAD-9002',
  NETWORK_ERROR: 'CAD-9003',
  SERIALIZATION_ERROR: 'CAD-9004',
} as const;

export type ErrorCodeValue = (typeof ErrorCode)[keyof typeof ErrorCode];

// ---------------------------------------------------------------------------
// Base error class
// ---------------------------------------------------------------------------

export interface AppErrorOptions {
  code: ErrorCodeValue;
  httpStatus: number;
  message: string;
  userMessage?: string;
  details?: Record<string, unknown>;
  cause?: Error;
}

export class AppError extends Error {
  readonly code: ErrorCodeValue;
  readonly httpStatus: number;
  readonly userMessage: string;
  readonly details: Record<string, unknown>;
  readonly timestamp: string;

  constructor(options: AppErrorOptions) {
    super(options.message);
    this.name = 'AppError';
    this.code = options.code;
    this.httpStatus = options.httpStatus;
    this.userMessage = options.userMessage ?? options.message;
    this.details = options.details ?? {};
    this.timestamp = new Date().toISOString();

    if (options.cause) {
      this.cause = options.cause;
    }

    // Capture proper stack trace
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, this.constructor);
    }
  }

  /**
   * Convert to a JSON-safe object suitable for API responses.
   * Internal details and stack traces are excluded for security.
   */
  toJSON(): Record<string, unknown> {
    return {
      error: {
        code: this.code,
        message: this.userMessage,
        timestamp: this.timestamp,
      },
    };
  }

  /**
   * Convert to a detailed object for logging (includes internals).
   */
  toLogObject(): Record<string, unknown> {
    return {
      name: this.name,
      code: this.code,
      httpStatus: this.httpStatus,
      message: this.message,
      userMessage: this.userMessage,
      details: this.details,
      timestamp: this.timestamp,
      stack: this.stack,
      cause: this.cause instanceof Error ? this.cause.message : undefined,
    };
  }
}

// ---------------------------------------------------------------------------
// Specialized error classes
// ---------------------------------------------------------------------------

export class ValidationError extends AppError {
  readonly fieldErrors: Array<{ field: string; message: string }>;

  constructor(
    message: string,
    options?: {
      fields?: Array<{ field: string; message: string }>;
      code?: ErrorCodeValue;
      details?: Record<string, unknown>;
      cause?: Error;
    },
  ) {
    super({
      code: options?.code ?? ErrorCode.VALIDATION_FAILED,
      httpStatus: 400,
      message,
      ...(options?.details ? { details: options.details } : {}),
      ...(options?.cause ? { cause: options.cause } : {}),
    });
    this.name = 'ValidationError';
    this.fieldErrors = options?.fields ?? [];
  }

  override toJSON(): Record<string, unknown> {
    const base = super.toJSON() as { error: Record<string, unknown> };
    if (this.fieldErrors.length > 0) {
      base.error['fields'] = this.fieldErrors;
    }
    return base;
  }
}

export class AuthError extends AppError {
  constructor(
    message: string,
    options?: {
      code?: ErrorCodeValue;
      httpStatus?: number;
      details?: Record<string, unknown>;
      cause?: Error;
    },
  ) {
    super({
      code: options?.code ?? ErrorCode.UNAUTHORIZED,
      httpStatus: options?.httpStatus ?? 401,
      message,
      userMessage: 'Authentication required.',
      ...(options?.details ? { details: options.details } : {}),
      ...(options?.cause ? { cause: options.cause } : {}),
    });
    this.name = 'AuthError';
  }
}

export class NotFoundError extends AppError {
  constructor(
    resourceType: string,
    resourceId: string,
    options?: { code?: ErrorCodeValue; cause?: Error },
  ) {
    super({
      code: options?.code ?? ErrorCode.RESOURCE_NOT_FOUND,
      httpStatus: 404,
      message: `${resourceType} '${resourceId}' not found`,
      ...(options?.cause ? { cause: options.cause } : {}),
    });
    this.name = 'NotFoundError';
  }
}

export class RateLimitError extends AppError {
  readonly retryAfterMs: number;

  constructor(
    retryAfterMs: number,
    options?: { code?: ErrorCodeValue; message?: string },
  ) {
    super({
      code: options?.code ?? ErrorCode.RATE_LIMIT_EXCEEDED,
      httpStatus: 429,
      message: options?.message ?? 'Rate limit exceeded',
      userMessage: `Rate limit exceeded. Please retry after ${Math.ceil(retryAfterMs / 1000)} seconds.`,
    });
    this.name = 'RateLimitError';
    this.retryAfterMs = retryAfterMs;
  }

  get retryAfterSeconds(): number {
    return Math.ceil(this.retryAfterMs / 1000);
  }
}

export class BillingError extends AppError {
  readonly requiredTier?: string;

  constructor(
    message: string,
    options?: {
      code?: ErrorCodeValue;
      httpStatus?: number;
      requiredTier?: string;
      details?: Record<string, unknown>;
      cause?: Error;
    },
  ) {
    super({
      code: options?.code ?? ErrorCode.TIER_UPGRADE_REQUIRED,
      httpStatus: options?.httpStatus ?? 403,
      message,
      userMessage: options?.requiredTier
        ? `This feature requires the ${options.requiredTier} plan or higher.`
        : message,
      ...(options?.details ? { details: options.details } : {}),
      ...(options?.cause ? { cause: options.cause } : {}),
    });
    this.name = 'BillingError';
    if (options?.requiredTier) this.requiredTier = options.requiredTier;
  }
}

export class AgentError extends AppError {
  constructor(
    message: string,
    options?: {
      code?: ErrorCodeValue;
      httpStatus?: number;
      details?: Record<string, unknown>;
      cause?: Error;
    },
  ) {
    super({
      code: options?.code ?? ErrorCode.AGENT_FAILED,
      httpStatus: options?.httpStatus ?? 500,
      message,
      ...(options?.details ? { details: options.details } : {}),
      ...(options?.cause ? { cause: options.cause } : {}),
    });
    this.name = 'AgentError';
  }
}

export class PluginError extends AppError {
  readonly pluginName: string;

  constructor(
    pluginName: string,
    message: string,
    options?: {
      code?: ErrorCodeValue;
      details?: Record<string, unknown>;
      cause?: Error;
    },
  ) {
    super({
      code: options?.code ?? ErrorCode.PLUGIN_EXECUTION_ERROR,
      httpStatus: 500,
      message: `Plugin '${pluginName}': ${message}`,
      ...(options?.details ? { details: options.details } : {}),
      ...(options?.cause ? { cause: options.cause } : {}),
    });
    this.name = 'PluginError';
    this.pluginName = pluginName;
  }
}

export class ConfigError extends AppError {
  constructor(
    message: string,
    options?: {
      code?: ErrorCodeValue;
      details?: Record<string, unknown>;
      cause?: Error;
    },
  ) {
    super({
      code: options?.code ?? ErrorCode.CONFIG_INVALID,
      httpStatus: 500,
      message,
      ...(options?.details ? { details: options.details } : {}),
      ...(options?.cause ? { cause: options.cause } : {}),
    });
    this.name = 'ConfigError';
  }
}

export class InternalError extends AppError {
  constructor(
    message: string,
    options?: {
      code?: ErrorCodeValue;
      details?: Record<string, unknown>;
      cause?: Error;
    },
  ) {
    super({
      code: options?.code ?? ErrorCode.INTERNAL_ERROR,
      httpStatus: 500,
      message,
      userMessage: 'An internal error occurred. Please try again later.',
      ...(options?.details ? { details: options.details } : {}),
      ...(options?.cause ? { cause: options.cause } : {}),
    });
    this.name = 'InternalError';
  }
}

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------

/**
 * Wrap an unknown thrown value into an AppError.
 */
export function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  if (err instanceof Error) {
    return new InternalError(err.message, { cause: err });
  }
  return new InternalError(String(err));
}

/**
 * Check if an error is an AppError with a specific code.
 */
export function isErrorCode(err: unknown, code: ErrorCodeValue): boolean {
  return err instanceof AppError && err.code === code;
}
