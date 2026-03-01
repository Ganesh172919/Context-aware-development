/**
 * Advanced Circuit Breaker v2 — Enhanced fault tolerance with bulkhead isolation.
 *
 * States: CLOSED → OPEN → HALF_OPEN → CLOSED
 * Features: configurable thresholds, state callbacks, bulkhead concurrency, registry.
 */

export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface CircuitOptions {
  failureThreshold: number;
  resetTimeoutMs: number;
  halfOpenMax: number;
  bulkheadConcurrency: number;
  onStateChange?: (from: CircuitState, to: CircuitState, name: string) => void;
}

export class AdvancedCircuitBreaker {
  private state: CircuitState = 'CLOSED';
  private failures = 0;
  private successes = 0;
  private total = 0;
  private consecutive = 0;
  private openedAt = 0;
  private halfOpenAttempts = 0;
  private activeRequests = 0;
  private history: Array<{ from: CircuitState; to: CircuitState; at: string }> = [];

  constructor(private name: string, private opts: CircuitOptions) {}

  async execute<T>(fn: () => Promise<T>): Promise<T> {
    this.total++;
    if (this.activeRequests >= this.opts.bulkheadConcurrency) throw new Error(`Bulkhead limit reached for "${this.name}"`);
    if (this.state === 'OPEN') {
      if (Date.now() - this.openedAt >= this.opts.resetTimeoutMs) this.transition('HALF_OPEN');
      else throw new Error(`Circuit "${this.name}" is OPEN`);
    }
    if (this.state === 'HALF_OPEN' && this.halfOpenAttempts >= this.opts.halfOpenMax) {
      this.transition('OPEN'); throw new Error(`Circuit "${this.name}" returned to OPEN`);
    }
    this.activeRequests++;
    try {
      const result = await fn();
      this.successes++; this.consecutive = 0;
      if (this.state === 'HALF_OPEN') { this.halfOpenAttempts++; if (this.halfOpenAttempts >= this.opts.halfOpenMax) this.transition('CLOSED'); }
      return result;
    } catch (err) {
      this.failures++; this.consecutive++;
      if (this.state === 'HALF_OPEN') this.transition('OPEN');
      else if (this.consecutive >= this.opts.failureThreshold) this.transition('OPEN');
      throw err;
    } finally { this.activeRequests--; }
  }

  private transition(to: CircuitState): void {
    const from = this.state; this.state = to;
    this.history.push({ from, to, at: new Date().toISOString() });
    if (to === 'OPEN') { this.openedAt = Date.now(); this.halfOpenAttempts = 0; }
    if (to === 'HALF_OPEN') this.halfOpenAttempts = 0;
    if (to === 'CLOSED') this.consecutive = 0;
    this.opts.onStateChange?.(from, to, this.name);
  }

  getState(): CircuitState { return this.state; }
  getMetrics() {
    return { state: this.state, total: this.total, successes: this.successes, failures: this.failures, consecutive: this.consecutive, active: this.activeRequests, history: [...this.history] };
  }
  reset(): void { this.state = 'CLOSED'; this.failures = 0; this.successes = 0; this.consecutive = 0; this.halfOpenAttempts = 0; this.total = 0; }
}

export class CircuitBreakerManager {
  private breakers = new Map<string, AdvancedCircuitBreaker>();
  get(name: string, opts?: Partial<CircuitOptions>): AdvancedCircuitBreaker {
    let cb = this.breakers.get(name);
    if (!cb) {
      const options: CircuitOptions = {
        failureThreshold: opts?.failureThreshold ?? 5,
        resetTimeoutMs: opts?.resetTimeoutMs ?? 30_000,
        halfOpenMax: opts?.halfOpenMax ?? 3,
        bulkheadConcurrency: opts?.bulkheadConcurrency ?? 20,
      };
      if (opts?.onStateChange !== undefined) options.onStateChange = opts.onStateChange;
      cb = new AdvancedCircuitBreaker(name, options);
      this.breakers.set(name, cb);
    }
    return cb;
  }
  getAll() { return [...this.breakers.entries()].map(([n, cb]) => ({ name: n, metrics: cb.getMetrics() })); }
  resetAll(): void { for (const cb of this.breakers.values()) cb.reset(); }
}

let manager: CircuitBreakerManager | null = null;
export function getCircuitBreakerManager(): CircuitBreakerManager {
  if (!manager) manager = new CircuitBreakerManager();
  return manager;
}
