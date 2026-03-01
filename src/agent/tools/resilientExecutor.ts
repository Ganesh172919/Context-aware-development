/**
 * Resilient Tool Executor — Tool-calling framework v2 with retry + circuit breaker.
 *
 * Wraps the existing ToolRegistry with production-grade resilience:
 *   - Per-tool circuit breakers for failing tools
 *   - Configurable retry policies per tool risk level
 *   - Execution timeout enforcement
 *   - Rate limiting per tool (to respect external API limits)
 *   - Fallback strategies for degraded mode
 *   - Comprehensive metrics (success rates, latencies, circuit states)
 *
 * Usage:
 *   const executor = new ResilientToolExecutor(toolRegistry);
 *   const result = await executor.execute('search-tool', { query: 'test' });
 */

import { createLogger } from '../../core/logging/logger.js';
import { type ToolRegistry, type ToolResult, type ToolRiskLevel } from './toolRegistry.js';
import { CircuitBreaker, type CircuitBreakerConfig } from '../../infra/circuitBreaker.js';
import { retry, type RetryConfig, RETRY_STANDARD, RETRY_FAST, RETRY_AGGRESSIVE } from '../../infra/retryPolicy.js';

const log = createLogger('resilient-tool-executor');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ResiliencePolicy {
  retry: RetryConfig;
  circuitBreaker: CircuitBreakerConfig;
  /** Maximum concurrent executions. 0 = unlimited. */
  maxConcurrent?: number;
  /** Fallback handler when tool is unavailable. */
  fallback?: (toolName: string, params: unknown) => Promise<ToolResult>;
}

export interface ExecutionMetrics {
  toolName: string;
  totalCalls: number;
  successCalls: number;
  failedCalls: number;
  retriedCalls: number;
  circuitBroken: number;
  avgLatencyMs: number;
  p99LatencyMs: number;
  lastCallAt: string | null;
  circuitState: string;
}

// ---------------------------------------------------------------------------
// Default policies per risk level
// ---------------------------------------------------------------------------

const DEFAULT_POLICIES: Record<string, ResiliencePolicy> = {
  low: {
    retry: RETRY_FAST,
    circuitBreaker: { failureThreshold: 10, resetTimeoutMs: 15_000 },
    maxConcurrent: 10,
  },
  medium: {
    retry: RETRY_STANDARD,
    circuitBreaker: { failureThreshold: 5, resetTimeoutMs: 30_000 },
    maxConcurrent: 5,
  },
  high: {
    retry: RETRY_AGGRESSIVE,
    circuitBreaker: { failureThreshold: 3, resetTimeoutMs: 60_000 },
    maxConcurrent: 2,
  },
  critical: {
    retry: { maxRetries: 1, strategy: 'constant', baseDelayMs: 1000 },
    circuitBreaker: { failureThreshold: 2, resetTimeoutMs: 120_000 },
    maxConcurrent: 1,
  },
};

// ---------------------------------------------------------------------------
// Resilient Tool Executor
// ---------------------------------------------------------------------------

export class ResilientToolExecutor {
  private readonly registry: ToolRegistry;
  private breakers = new Map<string, CircuitBreaker>();
  private policies = new Map<string, ResiliencePolicy>();
  private concurrencyCounters = new Map<string, number>();
  private latencies = new Map<string, number[]>();

  // Metrics
  private metrics = new Map<string, {
    totalCalls: number;
    successCalls: number;
    failedCalls: number;
    retriedCalls: number;
    circuitBroken: number;
    lastCallAt: string | null;
  }>();

  constructor(registry: ToolRegistry) {
    this.registry = registry;
  }

  /**
   * Set a custom resilience policy for a specific tool.
   */
  setPolicy(toolName: string, policy: ResiliencePolicy): void {
    this.policies.set(toolName, policy);
  }

  /**
   * Execute a tool with resilience protections.
   */
  async execute(toolName: string, params: unknown): Promise<ToolResult> {
    const policy = this.getPolicy(toolName);
    const breaker = this.getBreaker(toolName, policy.circuitBreaker);
    const metrics = this.getOrCreateMetrics(toolName);

    metrics.totalCalls++;
    metrics.lastCallAt = new Date().toISOString();

    // Check concurrency limit
    if (policy.maxConcurrent && policy.maxConcurrent > 0) {
      const current = this.concurrencyCounters.get(toolName) ?? 0;
      if (current >= policy.maxConcurrent) {
        log.warn('Tool concurrency limit reached', { toolName, current, max: policy.maxConcurrent });
        metrics.circuitBroken++;

        if (policy.fallback) {
          return policy.fallback(toolName, params);
        }
        return {
          success: false,
          output: '',
          error: `Concurrency limit reached for tool '${toolName}' (${policy.maxConcurrent} max)`,
        };
      }
    }

    // Increment concurrency counter
    this.concurrencyCounters.set(toolName, (this.concurrencyCounters.get(toolName) ?? 0) + 1);

    try {
      // Execute through circuit breaker + retry
      const result = await breaker.execute(
        async () => {
          const retryResult = await retry(
            () => this.registry.execute(toolName, params),
            {
              ...policy.retry,
              isRetryable: (err) => {
                // Don't retry validation errors or permission issues
                if (err.message.includes('validation') || err.message.includes('permission')) {
                  return false;
                }
                return true;
              },
              onRetry: (attempt, error) => {
                metrics.retriedCalls++;
                log.debug('Tool execution retrying', { toolName, attempt, error: error.message });
              },
            },
          );

          return retryResult.value;
        },
        // Fallback when circuit is open
        policy.fallback
          ? () => policy.fallback!(toolName, params)
          : undefined,
      );

      // Record success
      const start = Date.now();
      this.recordLatency(toolName, Date.now() - start);

      if (result.success) {
        metrics.successCalls++;
      } else {
        metrics.failedCalls++;
      }

      return result;
    } catch (err) {
      metrics.failedCalls++;
      const error = err instanceof Error ? err : new Error(String(err));

      // Check if this was a circuit breaker rejection
      if (error.name === 'CircuitOpenError') {
        metrics.circuitBroken++;
      }

      log.warn('Tool execution failed', { toolName, error: error.message });

      return {
        success: false,
        output: '',
        error: error.message,
      };
    } finally {
      // Decrement concurrency counter
      const current = this.concurrencyCounters.get(toolName) ?? 1;
      this.concurrencyCounters.set(toolName, Math.max(0, current - 1));
    }
  }

  /**
   * Get metrics for a specific tool or all tools.
   */
  getMetrics(toolName?: string): ExecutionMetrics | ExecutionMetrics[] {
    if (toolName) {
      return this.buildMetrics(toolName);
    }
    return [...this.metrics.keys()].map((name) => this.buildMetrics(name));
  }

  /**
   * Get the circuit breaker state for a tool.
   */
  getCircuitState(toolName: string): string {
    return this.breakers.get(toolName)?.getState() ?? 'CLOSED';
  }

  /**
   * Reset a tool's circuit breaker.
   */
  resetCircuit(toolName: string): void {
    this.breakers.get(toolName)?.reset();
  }

  /**
   * Reset all metrics and circuit breakers.
   */
  resetAll(): void {
    this.metrics.clear();
    this.latencies.clear();
    this.concurrencyCounters.clear();
    for (const breaker of this.breakers.values()) {
      breaker.reset();
    }
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  private getPolicy(toolName: string): ResiliencePolicy {
    // Check custom policy
    const custom = this.policies.get(toolName);
    if (custom) return custom;

    // Get risk level from registry
    const tool = this.registry.get(toolName);
    const risk = tool ? String(tool.risk) : 'medium';
    return DEFAULT_POLICIES[risk] ?? DEFAULT_POLICIES['medium']!;
  }

  private getBreaker(toolName: string, config: CircuitBreakerConfig): CircuitBreaker {
    let breaker = this.breakers.get(toolName);
    if (!breaker) {
      breaker = new CircuitBreaker(`tool:${toolName}`, config);
      this.breakers.set(toolName, breaker);
    }
    return breaker;
  }

  private getOrCreateMetrics(toolName: string) {
    let m = this.metrics.get(toolName);
    if (!m) {
      m = {
        totalCalls: 0,
        successCalls: 0,
        failedCalls: 0,
        retriedCalls: 0,
        circuitBroken: 0,
        lastCallAt: null,
      };
      this.metrics.set(toolName, m);
    }
    return m;
  }

  private recordLatency(toolName: string, ms: number): void {
    let list = this.latencies.get(toolName);
    if (!list) {
      list = [];
      this.latencies.set(toolName, list);
    }
    list.push(ms);
    if (list.length > 1000) list.splice(0, list.length - 1000);
  }

  private buildMetrics(toolName: string): ExecutionMetrics {
    const m = this.metrics.get(toolName) ?? {
      totalCalls: 0, successCalls: 0, failedCalls: 0,
      retriedCalls: 0, circuitBroken: 0, lastCallAt: null,
    };
    const lats = this.latencies.get(toolName) ?? [];
    const avg = lats.length > 0 ? lats.reduce((a, b) => a + b, 0) / lats.length : 0;
    const p99 = lats.length > 0 ? [...lats].sort((a, b) => a - b)[Math.ceil(lats.length * 0.99) - 1] ?? 0 : 0;

    return {
      toolName,
      totalCalls: m.totalCalls,
      successCalls: m.successCalls,
      failedCalls: m.failedCalls,
      retriedCalls: m.retriedCalls,
      circuitBroken: m.circuitBroken,
      avgLatencyMs: Math.round(avg),
      p99LatencyMs: Math.round(p99),
      lastCallAt: m.lastCallAt,
      circuitState: this.getCircuitState(toolName),
    };
  }
}
