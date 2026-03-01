/**
 * Retry Policy — Configurable retry strategies for recoverable operations.
 *
 * Features:
 *   - Exponential backoff with optional jitter
 *   - Linear backoff
 *   - Constant delay
 *   - Per-operation retry budget (max retries, max total duration)
 *   - Retryable error classifier
 *   - Abort signal integration
 *   - Retry event callbacks (for metrics/logging)
 *
 * Usage:
 *   const result = await retry(() => callExternalAPI(), {
 *     strategy: 'exponential',
 *     maxRetries: 3,
 *     baseDelayMs: 500,
 *   });
 */

import { createLogger } from '../core/logging/logger.js';

const log = createLogger('retry-policy');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type RetryStrategy = 'exponential' | 'linear' | 'constant';

export interface RetryConfig {
  /** Maximum number of retries (not counting the initial attempt). Default: 3. */
  maxRetries?: number;
  /** Backoff strategy. Default: 'exponential'. */
  strategy?: RetryStrategy;
  /** Base delay in ms. Default: 500. */
  baseDelayMs?: number;
  /** Maximum delay in ms (cap for exponential growth). Default: 30_000. */
  maxDelayMs?: number;
  /** Backoff multiplier for exponential strategy. Default: 2. */
  backoffMultiplier?: number;
  /** Maximum total duration for all retries in ms. Default: 120_000. */
  totalBudgetMs?: number;
  /** Add random jitter to prevent thundering herd. Default: true. */
  jitter?: boolean;
  /** Jitter range as fraction of computed delay (0..1). Default: 0.25. */
  jitterFraction?: number;
  /** Classify whether an error is retryable. Default: all errors are retryable. */
  isRetryable?: (error: Error) => boolean;
  /** Optional AbortSignal to cancel ongoing retries. */
  signal?: AbortSignal;
  /** Callback invoked before each retry attempt. */
  onRetry?: (attempt: number, error: Error, delayMs: number) => void;
}

export interface RetryResult<T> {
  /** The successful result value. */
  value: T;
  /** Total number of attempts (including the successful one). */
  attempts: number;
  /** Total elapsed time in ms. */
  totalMs: number;
  /** Delays between retries (ms). */
  delays: number[];
}

// ---------------------------------------------------------------------------
// Default configuration
// ---------------------------------------------------------------------------

const DEFAULTS: Required<Omit<RetryConfig, 'isRetryable' | 'signal' | 'onRetry'>> = {
  maxRetries: 3,
  strategy: 'exponential',
  baseDelayMs: 500,
  maxDelayMs: 30_000,
  backoffMultiplier: 2,
  totalBudgetMs: 120_000,
  jitter: true,
  jitterFraction: 0.25,
};

// ---------------------------------------------------------------------------
// Delay computation
// ---------------------------------------------------------------------------

function computeDelay(
  attempt: number,
  strategy: RetryStrategy,
  baseDelayMs: number,
  maxDelayMs: number,
  backoffMultiplier: number,
  jitter: boolean,
  jitterFraction: number,
): number {
  let delay: number;

  switch (strategy) {
    case 'exponential':
      delay = baseDelayMs * Math.pow(backoffMultiplier, attempt - 1);
      break;
    case 'linear':
      delay = baseDelayMs * attempt;
      break;
    case 'constant':
      delay = baseDelayMs;
      break;
    default:
      delay = baseDelayMs;
  }

  // Cap at max delay
  delay = Math.min(delay, maxDelayMs);

  // Apply jitter
  if (jitter) {
    const jitterAmount = delay * jitterFraction;
    delay += (Math.random() * 2 - 1) * jitterAmount;
    delay = Math.max(0, delay);
  }

  return Math.round(delay);
}

// ---------------------------------------------------------------------------
// Sleep utility
// ---------------------------------------------------------------------------

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new RetryAbortedError('Retry aborted before sleep'));
      return;
    }

    const timer = setTimeout(resolve, ms);

    if (signal) {
      const onAbort = () => {
        clearTimeout(timer);
        reject(new RetryAbortedError('Retry aborted during sleep'));
      };
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

// ---------------------------------------------------------------------------
// Retry function
// ---------------------------------------------------------------------------

/**
 * Execute an operation with configurable retry logic.
 *
 * @param operation  The async operation to retry on failure
 * @param config     Retry configuration
 * @returns          RetryResult with the value and attempt metadata
 */
export async function retry<T>(
  operation: () => Promise<T>,
  config?: RetryConfig,
): Promise<RetryResult<T>> {
  const maxRetries = config?.maxRetries ?? DEFAULTS.maxRetries;
  const strategy = config?.strategy ?? DEFAULTS.strategy;
  const baseDelayMs = config?.baseDelayMs ?? DEFAULTS.baseDelayMs;
  const maxDelayMs = config?.maxDelayMs ?? DEFAULTS.maxDelayMs;
  const backoffMultiplier = config?.backoffMultiplier ?? DEFAULTS.backoffMultiplier;
  const totalBudgetMs = config?.totalBudgetMs ?? DEFAULTS.totalBudgetMs;
  const jitter = config?.jitter ?? DEFAULTS.jitter;
  const jitterFraction = config?.jitterFraction ?? DEFAULTS.jitterFraction;
  const isRetryable = config?.isRetryable ?? (() => true);
  const signal = config?.signal;
  const onRetry = config?.onRetry;

  const startTime = Date.now();
  const delays: number[] = [];
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
    // Check abort signal
    if (signal?.aborted) {
      throw new RetryAbortedError('Retry aborted by signal');
    }

    // Check total budget
    const elapsed = Date.now() - startTime;
    if (attempt > 1 && elapsed >= totalBudgetMs) {
      throw new RetryBudgetExhaustedError(
        `Retry budget exhausted after ${attempt - 1} attempts (${elapsed}ms / ${totalBudgetMs}ms)`,
        lastError!,
        attempt - 1,
      );
    }

    try {
      const value = await operation();
      return {
        value,
        attempts: attempt,
        totalMs: Date.now() - startTime,
        delays,
      };
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));

      // Check if we've exhausted retries
      if (attempt > maxRetries) {
        break;
      }

      // Check if error is retryable
      if (!isRetryable(lastError)) {
        log.debug('Non-retryable error, giving up', {
          attempt,
          error: lastError.message,
        });
        break;
      }

      // Compute delay
      const delayMs = computeDelay(
        attempt,
        strategy,
        baseDelayMs,
        maxDelayMs,
        backoffMultiplier,
        jitter,
        jitterFraction,
      );
      delays.push(delayMs);

      log.debug('Retrying operation', {
        attempt,
        maxRetries,
        delayMs,
        error: lastError.message,
      });

      onRetry?.(attempt, lastError, delayMs);

      // Wait before retry
      await sleep(delayMs, signal);
    }
  }

  throw new RetryExhaustedError(
    `All ${maxRetries + 1} attempts failed`,
    lastError!,
    maxRetries + 1,
  );
}

// ---------------------------------------------------------------------------
// Retry-specific errors
// ---------------------------------------------------------------------------

export class RetryExhaustedError extends Error {
  readonly attempts: number;
  readonly lastError: Error;

  constructor(message: string, lastError: Error, attempts: number) {
    super(message);
    this.name = 'RetryExhaustedError';
    this.lastError = lastError;
    this.attempts = attempts;
    this.cause = lastError;
  }
}

export class RetryBudgetExhaustedError extends Error {
  readonly attempts: number;
  readonly lastError: Error;

  constructor(message: string, lastError: Error, attempts: number) {
    super(message);
    this.name = 'RetryBudgetExhaustedError';
    this.lastError = lastError;
    this.attempts = attempts;
    this.cause = lastError;
  }
}

export class RetryAbortedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RetryAbortedError';
  }
}

// ---------------------------------------------------------------------------
// Pre-built retry policies
// ---------------------------------------------------------------------------

/** Quick retries for fast-failing operations (e.g., in-process locks). */
export const RETRY_FAST: RetryConfig = {
  maxRetries: 3,
  strategy: 'constant',
  baseDelayMs: 100,
  maxDelayMs: 100,
  totalBudgetMs: 1_000,
  jitter: true,
};

/** Standard retry for API calls (e.g., LLM, Stripe). */
export const RETRY_STANDARD: RetryConfig = {
  maxRetries: 3,
  strategy: 'exponential',
  baseDelayMs: 500,
  maxDelayMs: 10_000,
  totalBudgetMs: 30_000,
  jitter: true,
};

/** Aggressive retry for critical operations (e.g., billing webhooks). */
export const RETRY_AGGRESSIVE: RetryConfig = {
  maxRetries: 5,
  strategy: 'exponential',
  baseDelayMs: 1_000,
  maxDelayMs: 60_000,
  backoffMultiplier: 2,
  totalBudgetMs: 300_000,
  jitter: true,
};

/** No retries — execute once. */
export const RETRY_NONE: RetryConfig = {
  maxRetries: 0,
};

// ---------------------------------------------------------------------------
// Utility: retryable error classification helpers
// ---------------------------------------------------------------------------

/** Returns true for transient network-like errors (ECONNRESET, ETIMEDOUT, etc.). */
export function isTransientError(error: Error): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  const transientCodes = new Set([
    'ECONNRESET',
    'ECONNREFUSED',
    'ETIMEDOUT',
    'ENOTFOUND',
    'EPIPE',
    'EAI_AGAIN',
    'EHOSTUNREACH',
    'ENETUNREACH',
  ]);
  if (code && transientCodes.has(code)) return true;

  // Check for HTTP status-based retryable errors
  const message = error.message.toLowerCase();
  if (message.includes('429') || message.includes('rate limit')) return true;
  if (message.includes('502') || message.includes('503') || message.includes('504')) return true;
  if (message.includes('timeout')) return true;

  return false;
}

/** Returns true for HTTP 5xx and 429 errors. */
export function isRetryableHttpStatus(status: number): boolean {
  if (status === 429) return true;
  if (status >= 500 && status < 600) return true;
  return false;
}
