/**
 * Global Error Boundary
 *
 * Centralized error handling, normalization, and reporting.
 * Catches unhandled errors across all system layers and:
 *   - Normalizes them into AppError instances
 *   - Logs structured error information
 *   - Emits error events via the event bus
 *   - Tracks error metrics for observability
 *   - Provides circuit-breaker style error budgets
 *
 * Features:
 *   - Process-level unhandled rejection/exception handlers
 *   - Per-module error rate tracking
 *   - Error budget tracking (SLO-aligned)
 *   - Error aggregation for dashboards
 *   - Custom error handlers per error code
 *
 * Usage:
 *   const boundary = getErrorBoundary();
 *   boundary.install();
 *   boundary.wrap('billing', async () => { ... });
 */

import { createLogger } from '../logging/logger.js';
import { AppError, toAppError, type ErrorCodeValue } from './appError.js';
import { getEventBus, type BaseEvent } from '../events/eventBus.js';

const log = createLogger('error-boundary');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ErrorEvent extends BaseEvent {
  readonly error: {
    name: string;
    code: string;
    message: string;
    httpStatus: number;
    module?: string;
  };
}

export type ErrorHandler = (error: AppError, module: string) => void | Promise<void>;

interface ErrorBucket {
  module: string;
  count: number;
  firstSeen: number;
  lastSeen: number;
  lastError: string;
  codes: Map<string, number>;
}

export interface ErrorBudget {
  module: string;
  /** Maximum allowed errors per window. */
  maxErrors: number;
  /** Time window in milliseconds. */
  windowMs: number;
  /** Current error count in the window. */
  currentErrors: number;
  /** Whether the budget is exhausted. */
  exhausted: boolean;
}

export interface ErrorBoundaryOptions {
  /** Install process-level handlers (unhandledRejection, uncaughtException). Default: true. */
  installProcessHandlers?: boolean;
  /** Error budget window in ms. Default: 60000 (1 minute). */
  budgetWindowMs?: number;
  /** Default error budget per module. Default: 100. */
  defaultBudget?: number;
}

// ---------------------------------------------------------------------------
// Implementation
// ---------------------------------------------------------------------------

export class ErrorBoundary {
  private errorBuckets = new Map<string, ErrorBucket>();
  private errorBudgets = new Map<string, { maxErrors: number; windowMs: number }>();
  private errorWindows = new Map<string, number[]>();
  private customHandlers = new Map<ErrorCodeValue, ErrorHandler[]>();
  private globalHandlers: ErrorHandler[] = [];
  private readonly budgetWindowMs: number;
  private readonly defaultBudget: number;
  private installed = false;
  private totalErrors = 0;

  constructor(options: ErrorBoundaryOptions = {}) {
    this.budgetWindowMs = options.budgetWindowMs ?? 60_000;
    this.defaultBudget = options.defaultBudget ?? 100;

    if (options.installProcessHandlers !== false) {
      this.installProcessHandlers();
    }
  }

  /**
   * Install process-level error handlers.
   */
  install(): void {
    if (this.installed) return;
    this.installProcessHandlers();
    this.installed = true;
    log.info('Error boundary installed');
  }

  /**
   * Wrap an async function with error boundary protection.
   * Catches any thrown errors, normalizes them, and invokes handlers.
   */
  async wrap<T>(module: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      const appError = toAppError(err);
      this.handleError(appError, module);
      throw appError;
    }
  }

  /**
   * Wrap a sync function with error boundary protection.
   */
  wrapSync<T>(module: string, fn: () => T): T {
    try {
      return fn();
    } catch (err) {
      const appError = toAppError(err);
      this.handleError(appError, module);
      throw appError;
    }
  }

  /**
   * Report an error without re-throwing.
   * Useful for non-fatal errors that should be tracked.
   */
  report(error: unknown, module = 'unknown'): AppError {
    const appError = toAppError(error);
    this.handleError(appError, module);
    return appError;
  }

  /**
   * Register a handler for a specific error code.
   */
  onErrorCode(code: ErrorCodeValue, handler: ErrorHandler): () => void {
    const handlers = this.customHandlers.get(code) ?? [];
    handlers.push(handler);
    this.customHandlers.set(code, handlers);

    return () => {
      const current = this.customHandlers.get(code);
      if (current) {
        this.customHandlers.set(
          code,
          current.filter((h) => h !== handler),
        );
      }
    };
  }

  /**
   * Register a global error handler (called for all errors).
   */
  onError(handler: ErrorHandler): () => void {
    this.globalHandlers.push(handler);
    return () => {
      this.globalHandlers = this.globalHandlers.filter((h) => h !== handler);
    };
  }

  /**
   * Set error budget for a module.
   */
  setBudget(module: string, maxErrors: number, windowMs?: number): void {
    this.errorBudgets.set(module, {
      maxErrors,
      windowMs: windowMs ?? this.budgetWindowMs,
    });
  }

  /**
   * Check if a module's error budget is exhausted.
   */
  isBudgetExhausted(module: string): boolean {
    const budget = this.errorBudgets.get(module);
    if (!budget) return false;

    const window = this.errorWindows.get(module) ?? [];
    const cutoff = Date.now() - budget.windowMs;
    const recentErrors = window.filter((ts) => ts > cutoff).length;

    return recentErrors >= budget.maxErrors;
  }

  /**
   * Get error budget status for a module.
   */
  getBudget(module: string): ErrorBudget {
    const config = this.errorBudgets.get(module) ?? {
      maxErrors: this.defaultBudget,
      windowMs: this.budgetWindowMs,
    };

    const window = this.errorWindows.get(module) ?? [];
    const cutoff = Date.now() - config.windowMs;
    const currentErrors = window.filter((ts) => ts > cutoff).length;

    return {
      module,
      maxErrors: config.maxErrors,
      windowMs: config.windowMs,
      currentErrors,
      exhausted: currentErrors >= config.maxErrors,
    };
  }

  /**
   * Get error statistics for a module.
   */
  getStats(module: string): ErrorBucket | undefined {
    return this.errorBuckets.get(module);
  }

  /**
   * Get error statistics for all modules.
   */
  getAllStats(): ErrorBucket[] {
    return [...this.errorBuckets.values()];
  }

  /**
   * Get overall diagnostics.
   */
  diagnostics(): {
    installed: boolean;
    totalErrors: number;
    modules: number;
    budgets: ErrorBudget[];
    topErrors: Array<{ module: string; count: number; lastError: string }>;
  } {
    const budgets = [...this.errorBudgets.keys()].map((m) => this.getBudget(m));
    const topErrors = [...this.errorBuckets.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, 10)
      .map((b) => ({ module: b.module, count: b.count, lastError: b.lastError }));

    return {
      installed: this.installed,
      totalErrors: this.totalErrors,
      modules: this.errorBuckets.size,
      budgets,
      topErrors,
    };
  }

  /**
   * Reset all tracking data.
   */
  reset(): void {
    this.errorBuckets.clear();
    this.errorWindows.clear();
    this.customHandlers.clear();
    this.globalHandlers = [];
    this.totalErrors = 0;
    log.debug('Error boundary reset');
  }

  // -------------------------------------------------------------------------
  // Private
  // -------------------------------------------------------------------------

  private handleError(error: AppError, module: string): void {
    this.totalErrors++;

    // Update bucket stats
    const bucket = this.errorBuckets.get(module) ?? {
      module,
      count: 0,
      firstSeen: Date.now(),
      lastSeen: 0,
      lastError: '',
      codes: new Map<string, number>(),
    };
    bucket.count++;
    bucket.lastSeen = Date.now();
    bucket.lastError = error.message;
    bucket.codes.set(error.code, (bucket.codes.get(error.code) ?? 0) + 1);
    this.errorBuckets.set(module, bucket);

    // Update error window
    const window = this.errorWindows.get(module) ?? [];
    window.push(Date.now());
    // Clean old entries
    const cutoff = Date.now() - this.budgetWindowMs;
    const cleaned = window.filter((ts) => ts > cutoff);
    this.errorWindows.set(module, cleaned);

    // Log the error
    log.error(`[${module}] ${error.message}`, error, {
      code: error.code,
      httpStatus: error.httpStatus,
      module,
      totalErrors: this.totalErrors,
    });

    // Emit error event
    try {
      const event: ErrorEvent = {
        timestamp: new Date().toISOString(),
        error: {
          name: error.name,
          code: error.code,
          message: error.message,
          httpStatus: error.httpStatus,
          module,
        },
      };
      getEventBus().emitSync('error.occurred', event);
    } catch {
      // Don't let event bus errors cascade
    }

    // Invoke code-specific handlers
    const codeHandlers = this.customHandlers.get(error.code);
    if (codeHandlers) {
      for (const handler of codeHandlers) {
        try {
          void handler(error, module);
        } catch {
          // Don't let handler errors cascade
        }
      }
    }

    // Invoke global handlers
    for (const handler of this.globalHandlers) {
      try {
        void handler(error, module);
      } catch {
        // Don't let handler errors cascade
      }
    }

    // Check budget
    if (this.isBudgetExhausted(module)) {
      log.warn('Error budget exhausted', {
        module,
        budget: this.getBudget(module),
      });
    }
  }

  private installProcessHandlers(): void {
    process.on('unhandledRejection', (reason) => {
      const error = toAppError(reason);
      this.handleError(error, 'unhandled-promise');
    });

    process.on('uncaughtException', (err) => {
      const error = toAppError(err);
      this.handleError(error, 'uncaught-exception');
      // Re-throw to allow process to crash if needed
    });
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: ErrorBoundary | null = null;

export function getErrorBoundary(options?: ErrorBoundaryOptions): ErrorBoundary {
  if (!_instance) {
    _instance = new ErrorBoundary(options);
  }
  return _instance;
}

export function resetErrorBoundary(): void {
  if (_instance) {
    _instance.reset();
    _instance = null;
  }
}
