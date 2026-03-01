/**
 * Circuit Breaker — Protects against cascading failures in external calls.
 *
 * Implements the three-state circuit breaker pattern:
 *   1. CLOSED   — Normal operation, requests pass through
 *   2. OPEN     — Too many failures, requests short-circuit immediately
 *   3. HALF_OPEN — After cooldown, allow a probe request to test recovery
 *
 * Features:
 *   - Per-operation circuit breakers (one per service/endpoint)
 *   - Configurable failure thresholds and cooldown periods
 *   - Sliding window failure tracking
 *   - Event emission on state transitions
 *   - Metrics integration (success/failure/rejection counts)
 *   - Named circuits for observability
 *
 * Usage:
 *   const breaker = new CircuitBreaker('llm-openai', { failureThreshold: 5 });
 *   const result = await breaker.execute(() => callOpenAI(prompt));
 */

import { createLogger } from '../core/logging/logger.js';
import { getEventBus, type BaseEvent } from '../core/events/eventBus.js';

const log = createLogger('circuit-breaker');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface CircuitBreakerConfig {
  /** Number of failures before opening the circuit. Default: 5. */
  failureThreshold?: number;
  /** Duration (ms) the circuit stays open before moving to half-open. Default: 30_000. */
  resetTimeoutMs?: number;
  /** Duration (ms) of the sliding window for tracking failures. Default: 60_000. */
  slidingWindowMs?: number;
  /** Number of successful probes in half-open before closing. Default: 2. */
  halfOpenSuccessThreshold?: number;
  /** Timeout (ms) for individual operations. Default: undefined (no timeout). */
  operationTimeoutMs?: number;
  /** Custom error classifier — return true if the error should count as a failure. */
  isFailure?: (error: Error) => boolean;
}

export interface CircuitBreakerMetrics {
  name: string;
  state: CircuitState;
  totalRequests: number;
  totalSuccesses: number;
  totalFailures: number;
  totalRejections: number;
  consecutiveFailures: number;
  lastFailureTime: number | null;
  lastSuccessTime: number | null;
  stateChangedAt: number;
}

/** Event emitted on state transitions. */
export interface CircuitStateChangedEvent extends BaseEvent {
  circuitName: string;
  previousState: CircuitState;
  newState: CircuitState;
  metrics: CircuitBreakerMetrics;
}

// ---------------------------------------------------------------------------
// Internal: Sliding window failure tracker
// ---------------------------------------------------------------------------

class SlidingWindow {
  private timestamps: number[] = [];
  private readonly windowMs: number;

  constructor(windowMs: number) {
    this.windowMs = windowMs;
  }

  record(): void {
    this.timestamps.push(Date.now());
    this.prune();
  }

  count(): number {
    this.prune();
    return this.timestamps.length;
  }

  clear(): void {
    this.timestamps = [];
  }

  private prune(): void {
    const cutoff = Date.now() - this.windowMs;
    while (this.timestamps.length > 0 && this.timestamps[0]! < cutoff) {
      this.timestamps.shift();
    }
  }
}

// ---------------------------------------------------------------------------
// Circuit Breaker implementation
// ---------------------------------------------------------------------------

const DEFAULT_CONFIG: Required<Omit<CircuitBreakerConfig, 'operationTimeoutMs' | 'isFailure'>> = {
  failureThreshold: 5,
  resetTimeoutMs: 30_000,
  slidingWindowMs: 60_000,
  halfOpenSuccessThreshold: 2,
};

export class CircuitBreaker {
  readonly name: string;
  private state: CircuitState = 'CLOSED';
  private readonly config: Required<Omit<CircuitBreakerConfig, 'operationTimeoutMs' | 'isFailure'>>;
  private readonly operationTimeoutMs: number | undefined;
  private readonly isFailure: (error: Error) => boolean;

  private failureWindow: SlidingWindow;
  private halfOpenSuccesses = 0;
  private stateChangedAt = Date.now();
  private lastFailureTime: number | null = null;
  private lastSuccessTime: number | null = null;

  // Metrics counters
  private totalRequests = 0;
  private totalSuccesses = 0;
  private totalFailures = 0;
  private totalRejections = 0;
  private consecutiveFailures = 0;

  constructor(name: string, config?: CircuitBreakerConfig) {
    this.name = name;
    this.config = {
      failureThreshold: config?.failureThreshold ?? DEFAULT_CONFIG.failureThreshold,
      resetTimeoutMs: config?.resetTimeoutMs ?? DEFAULT_CONFIG.resetTimeoutMs,
      slidingWindowMs: config?.slidingWindowMs ?? DEFAULT_CONFIG.slidingWindowMs,
      halfOpenSuccessThreshold:
        config?.halfOpenSuccessThreshold ?? DEFAULT_CONFIG.halfOpenSuccessThreshold,
    };
    this.operationTimeoutMs = config?.operationTimeoutMs;
    this.isFailure = config?.isFailure ?? (() => true);
    this.failureWindow = new SlidingWindow(this.config.slidingWindowMs);

    log.debug('Circuit breaker created', { name, config: this.config });
  }

  /**
   * Execute an operation through the circuit breaker.
   *
   * @param operation  The async operation to protect
   * @param fallback   Optional fallback when circuit is open
   * @returns          The operation result or fallback value
   * @throws           CircuitOpenError if circuit is open and no fallback
   */
  async execute<T>(operation: () => Promise<T>, fallback?: () => T | Promise<T>): Promise<T> {
    this.totalRequests++;

    // Check if circuit should transition from OPEN → HALF_OPEN
    if (this.state === 'OPEN') {
      if (Date.now() - this.stateChangedAt >= this.config.resetTimeoutMs) {
        this.transitionTo('HALF_OPEN');
      } else {
        this.totalRejections++;
        log.debug('Circuit open — request rejected', { name: this.name });

        if (fallback) {
          return fallback();
        }
        throw new CircuitOpenError(this.name, this.config.resetTimeoutMs);
      }
    }

    // Execute the operation
    try {
      const result = await this.executeWithTimeout(operation);
      this.onSuccess();
      return result;
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));

      if (this.isFailure(error)) {
        this.onFailure();
      }

      throw err;
    }
  }

  /**
   * Get the current state of the circuit breaker.
   */
  getState(): CircuitState {
    return this.state;
  }

  /**
   * Get comprehensive metrics for this circuit breaker.
   */
  getMetrics(): CircuitBreakerMetrics {
    return {
      name: this.name,
      state: this.state,
      totalRequests: this.totalRequests,
      totalSuccesses: this.totalSuccesses,
      totalFailures: this.totalFailures,
      totalRejections: this.totalRejections,
      consecutiveFailures: this.consecutiveFailures,
      lastFailureTime: this.lastFailureTime,
      lastSuccessTime: this.lastSuccessTime,
      stateChangedAt: this.stateChangedAt,
    };
  }

  /**
   * Manually reset the circuit breaker to CLOSED state.
   */
  reset(): void {
    this.transitionTo('CLOSED');
    this.failureWindow.clear();
    this.halfOpenSuccesses = 0;
    this.consecutiveFailures = 0;
    log.info('Circuit breaker manually reset', { name: this.name });
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  private async executeWithTimeout<T>(operation: () => Promise<T>): Promise<T> {
    if (!this.operationTimeoutMs) {
      return operation();
    }

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Circuit breaker "${this.name}": operation timed out after ${this.operationTimeoutMs}ms`));
      }, this.operationTimeoutMs!);

      operation()
        .then((result) => {
          clearTimeout(timer);
          resolve(result);
        })
        .catch((err) => {
          clearTimeout(timer);
          reject(err);
        });
    });
  }

  private onSuccess(): void {
    this.totalSuccesses++;
    this.consecutiveFailures = 0;
    this.lastSuccessTime = Date.now();

    if (this.state === 'HALF_OPEN') {
      this.halfOpenSuccesses++;
      if (this.halfOpenSuccesses >= this.config.halfOpenSuccessThreshold) {
        this.transitionTo('CLOSED');
        this.failureWindow.clear();
        this.halfOpenSuccesses = 0;
      }
    }
  }

  private onFailure(): void {
    this.totalFailures++;
    this.consecutiveFailures++;
    this.lastFailureTime = Date.now();
    this.failureWindow.record();

    if (this.state === 'HALF_OPEN') {
      // Single failure in half-open → back to open
      this.transitionTo('OPEN');
      this.halfOpenSuccesses = 0;
    } else if (this.state === 'CLOSED') {
      if (this.failureWindow.count() >= this.config.failureThreshold) {
        this.transitionTo('OPEN');
      }
    }
  }

  private transitionTo(newState: CircuitState): void {
    if (this.state === newState) return;

    const previousState = this.state;
    this.state = newState;
    this.stateChangedAt = Date.now();

    log.info('Circuit breaker state change', {
      name: this.name,
      from: previousState,
      to: newState,
    });

    // Emit event for observability
    try {
      const bus = getEventBus();
      const event: CircuitStateChangedEvent = {
        timestamp: new Date().toISOString(),
        circuitName: this.name,
        previousState,
        newState,
        metrics: this.getMetrics(),
      };
      bus.emitSync('circuit.state.changed', event);
    } catch {
      // Event bus may not be initialized — that's fine
    }
  }
}

// ---------------------------------------------------------------------------
// Circuit-specific error
// ---------------------------------------------------------------------------

export class CircuitOpenError extends Error {
  readonly circuitName: string;
  readonly retryAfterMs: number;

  constructor(circuitName: string, retryAfterMs: number) {
    super(
      `Circuit "${circuitName}" is OPEN. Retry after ${Math.ceil(retryAfterMs / 1000)}s.`,
    );
    this.name = 'CircuitOpenError';
    this.circuitName = circuitName;
    this.retryAfterMs = retryAfterMs;
  }
}

// ---------------------------------------------------------------------------
// Circuit Breaker Registry (manage named circuits centrally)
// ---------------------------------------------------------------------------

export class CircuitBreakerRegistry {
  private circuits = new Map<string, CircuitBreaker>();

  /**
   * Get or create a circuit breaker by name.
   */
  get(name: string, config?: CircuitBreakerConfig): CircuitBreaker {
    let breaker = this.circuits.get(name);
    if (!breaker) {
      breaker = new CircuitBreaker(name, config);
      this.circuits.set(name, breaker);
    }
    return breaker;
  }

  /**
   * Get metrics for all registered circuit breakers.
   */
  getAllMetrics(): CircuitBreakerMetrics[] {
    return [...this.circuits.values()].map((cb) => cb.getMetrics());
  }

  /**
   * Reset all circuit breakers.
   */
  resetAll(): void {
    for (const breaker of this.circuits.values()) {
      breaker.reset();
    }
  }

  /**
   * Get the count of circuits in each state.
   */
  stateSummary(): Record<CircuitState, number> {
    const summary: Record<CircuitState, number> = { CLOSED: 0, OPEN: 0, HALF_OPEN: 0 };
    for (const breaker of this.circuits.values()) {
      summary[breaker.getState()]++;
    }
    return summary;
  }

  /**
   * Remove a circuit breaker from the registry.
   */
  remove(name: string): boolean {
    return this.circuits.delete(name);
  }

  /**
   * Clear all circuit breakers.
   */
  clear(): void {
    this.circuits.clear();
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: CircuitBreakerRegistry | null = null;

export function getCircuitBreakerRegistry(): CircuitBreakerRegistry {
  if (!_instance) {
    _instance = new CircuitBreakerRegistry();
  }
  return _instance;
}

export function resetCircuitBreakerRegistry(): void {
  if (_instance) {
    _instance.clear();
    _instance = null;
  }
}
