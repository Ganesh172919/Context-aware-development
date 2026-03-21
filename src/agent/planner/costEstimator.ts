/**
 * Cost Estimator
 *
 * Predicts and tracks the token/compute cost of AI agent operations.
 * Uses historical data from past runs to improve estimates over time.
 *
 * Features:
 *   - Per-task token consumption prediction
 *   - Cost budgeting with pre-flight checks
 *   - Historical cost analysis for improving estimates
 *   - Cost attribution to operations, models, and users
 *   - Budget ceiling enforcement
 *   - Cost breakdown reports
 *   - Model-aware pricing calculations
 *
 * Usage:
 *   const estimator = new CostEstimator();
 *   const estimate = estimator.estimateTask('code_generation', { complexity: 'high' });
 *   if (estimator.checkBudget(estimate, remainingBudget)) {
 *     // Proceed with task
 *   }
 */

import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('cost-estimator');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ModelPricing {
  /** Model identifier (e.g., 'gpt-4', 'claude-3-sonnet'). */
  model: string;
  /** Cost per 1000 input tokens in USD. */
  inputCostPer1k: number;
  /** Cost per 1000 output tokens in USD. */
  outputCostPer1k: number;
  /** Maximum context window in tokens. */
  maxContextTokens: number;
  /** Maximum output tokens. */
  maxOutputTokens: number;
}

export interface CostEstimate {
  /** Estimated input tokens. */
  estimatedInputTokens: number;
  /** Estimated output tokens. */
  estimatedOutputTokens: number;
  /** Total estimated tokens. */
  estimatedTotalTokens: number;
  /** Estimated cost in USD. */
  estimatedCostUsd: number;
  /** Confidence level (0.0 - 1.0). */
  confidence: number;
  /** Estimation method used. */
  method: 'historical' | 'heuristic' | 'default';
  /** Breakdown by component. */
  breakdown?: Record<string, { tokens: number; costUsd: number }>;
}

export interface CostRecord {
  /** Unique record ID. */
  id: string;
  /** ISO timestamp. */
  timestamp: string;
  /** Operation type. */
  operation: string;
  /** Model used. */
  model: string;
  /** Actual input tokens. */
  inputTokens: number;
  /** Actual output tokens. */
  outputTokens: number;
  /** Actual cost in USD. */
  costUsd: number;
  /** Duration in ms. */
  durationMs: number;
  /** Whether the operation succeeded. */
  success: boolean;
  /** User/tenant ID. */
  userId?: string;
  /** Additional metadata. */
  metadata?: Record<string, unknown>;
}

export interface CostReport {
  /** Total cost in USD. */
  totalCostUsd: number;
  /** Total tokens consumed. */
  totalTokens: number;
  /** Total operations. */
  totalOperations: number;
  /** Cost per operation type. */
  byOperation: Record<
    string,
    { count: number; totalTokens: number; totalCostUsd: number; avgCostUsd: number }
  >;
  /** Cost per model. */
  byModel: Record<string, { count: number; totalTokens: number; totalCostUsd: number }>;
  /** Period covered. */
  period: { from: string; to: string };
}

export interface BudgetCheckResult {
  /** Whether operation is within budget. */
  withinBudget: boolean;
  /** Estimated cost of operation. */
  estimatedCost: number;
  /** Remaining budget after operation. */
  remainingAfter: number;
  /** Budget utilization percentage after operation. */
  utilizationPercent: number;
  /** Warning if close to budget limit. */
  warning?: string;
}

// ---------------------------------------------------------------------------
// Default model pricing
// ---------------------------------------------------------------------------

const DEFAULT_MODEL_PRICING: ModelPricing[] = [
  {
    model: 'gpt-4',
    inputCostPer1k: 0.03,
    outputCostPer1k: 0.06,
    maxContextTokens: 128_000,
    maxOutputTokens: 4096
  },
  {
    model: 'gpt-4-turbo',
    inputCostPer1k: 0.01,
    outputCostPer1k: 0.03,
    maxContextTokens: 128_000,
    maxOutputTokens: 4096
  },
  {
    model: 'gpt-3.5-turbo',
    inputCostPer1k: 0.0005,
    outputCostPer1k: 0.0015,
    maxContextTokens: 16_385,
    maxOutputTokens: 4096
  },
  {
    model: 'claude-3-opus',
    inputCostPer1k: 0.015,
    outputCostPer1k: 0.075,
    maxContextTokens: 200_000,
    maxOutputTokens: 4096
  },
  {
    model: 'claude-3-sonnet',
    inputCostPer1k: 0.003,
    outputCostPer1k: 0.015,
    maxContextTokens: 200_000,
    maxOutputTokens: 4096
  },
  {
    model: 'claude-3-haiku',
    inputCostPer1k: 0.00025,
    outputCostPer1k: 0.00125,
    maxContextTokens: 200_000,
    maxOutputTokens: 4096
  },
  {
    model: 'gemini-pro',
    inputCostPer1k: 0.00025,
    outputCostPer1k: 0.0005,
    maxContextTokens: 1_000_000,
    maxOutputTokens: 8192
  },
  {
    model: 'gemini-flash',
    inputCostPer1k: 0.000075,
    outputCostPer1k: 0.0003,
    maxContextTokens: 1_000_000,
    maxOutputTokens: 8192
  }
];

// ---------------------------------------------------------------------------
// Token estimation heuristics
// ---------------------------------------------------------------------------

const OPERATION_TOKEN_ESTIMATES: Record<
  string,
  { inputMultiplier: number; outputMultiplier: number }
> = {
  code_generation: { inputMultiplier: 1.0, outputMultiplier: 2.0 },
  code_review: { inputMultiplier: 1.5, outputMultiplier: 0.5 },
  refactoring: { inputMultiplier: 1.2, outputMultiplier: 1.5 },
  test_generation: { inputMultiplier: 0.8, outputMultiplier: 1.8 },
  planning: { inputMultiplier: 0.5, outputMultiplier: 1.0 },
  documentation: { inputMultiplier: 0.6, outputMultiplier: 1.5 },
  debugging: { inputMultiplier: 1.5, outputMultiplier: 0.8 },
  architecture_check: { inputMultiplier: 1.0, outputMultiplier: 0.3 }
};

const COMPLEXITY_MULTIPLIERS: Record<string, number> = {
  low: 0.5,
  medium: 1.0,
  high: 2.0,
  critical: 3.0
};

// ---------------------------------------------------------------------------
// Implementation
// ---------------------------------------------------------------------------

export class CostEstimator {
  private modelPricing: Map<string, ModelPricing>;
  private history: CostRecord[] = [];
  private readonly defaultModel: string;
  private readonly maxHistorySize: number;
  private recordCounter = 0;

  constructor(options?: {
    defaultModel?: string;
    maxHistorySize?: number;
    customPricing?: ModelPricing[];
  }) {
    this.defaultModel = options?.defaultModel ?? 'gpt-4-turbo';
    this.maxHistorySize = options?.maxHistorySize ?? 10_000;
    this.modelPricing = new Map();

    // Load default pricing
    for (const pricing of DEFAULT_MODEL_PRICING) {
      this.modelPricing.set(pricing.model, pricing);
    }

    // Load custom pricing overrides
    if (options?.customPricing) {
      for (const pricing of options.customPricing) {
        this.modelPricing.set(pricing.model, pricing);
      }
    }
  }

  /**
   * Estimate the cost of an operation.
   */
  estimateTask(
    operation: string,
    options?: {
      complexity?: 'low' | 'medium' | 'high' | 'critical';
      model?: string;
      contextSize?: number;
      codeSize?: number;
    }
  ): CostEstimate {
    const model = options?.model ?? this.defaultModel;
    const pricing = this.modelPricing.get(model);
    const complexity = options?.complexity ?? 'medium';

    // Try historical estimation first
    const historicalEstimate = this.estimateFromHistory(operation, model);
    if (historicalEstimate) {
      return historicalEstimate;
    }

    // Fallback to heuristic estimation
    const opConfig = OPERATION_TOKEN_ESTIMATES[operation] ?? {
      inputMultiplier: 1.0,
      outputMultiplier: 1.0
    };
    const complexityMult = COMPLEXITY_MULTIPLIERS[complexity] ?? 1.0;

    const baseInputTokens = options?.contextSize ?? 2000;
    const baseOutputTokens = options?.codeSize ?? 1000;

    const estimatedInputTokens = Math.round(
      baseInputTokens * opConfig.inputMultiplier * complexityMult
    );
    const estimatedOutputTokens = Math.round(
      baseOutputTokens * opConfig.outputMultiplier * complexityMult
    );
    const estimatedTotalTokens = estimatedInputTokens + estimatedOutputTokens;

    const estimatedCostUsd = pricing
      ? (estimatedInputTokens / 1000) * pricing.inputCostPer1k +
        (estimatedOutputTokens / 1000) * pricing.outputCostPer1k
      : 0;

    return {
      estimatedInputTokens,
      estimatedOutputTokens,
      estimatedTotalTokens,
      estimatedCostUsd: Math.round(estimatedCostUsd * 100_000) / 100_000,
      confidence: 0.4,
      method: 'heuristic'
    };
  }

  /**
   * Record actual cost for an operation (improves future estimates).
   */
  recordCost(record: Omit<CostRecord, 'id' | 'timestamp'>): CostRecord {
    const full: CostRecord = {
      ...record,
      id: `cost_${++this.recordCounter}`,
      timestamp: new Date().toISOString()
    };

    this.history.push(full);

    // Enforce max history size
    if (this.history.length > this.maxHistorySize) {
      this.history = this.history.slice(-this.maxHistorySize);
    }

    log.debug('Cost recorded', {
      operation: record.operation,
      model: record.model,
      tokens: record.inputTokens + record.outputTokens,
      costUsd: record.costUsd
    });

    return full;
  }

  /**
   * Check if an estimated cost fits within a budget.
   */
  checkBudget(
    estimate: CostEstimate,
    remainingBudgetUsd: number,
    totalBudgetUsd?: number
  ): BudgetCheckResult {
    const withinBudget = estimate.estimatedCostUsd <= remainingBudgetUsd;
    const remainingAfter = remainingBudgetUsd - estimate.estimatedCostUsd;
    const total = totalBudgetUsd ?? remainingBudgetUsd;
    const utilizationPercent = total > 0 ? ((total - remainingAfter) / total) * 100 : 100;

    let warning: string | undefined;
    if (utilizationPercent > 95) {
      warning = 'Critical: Over 95% of budget consumed';
    } else if (utilizationPercent > 80) {
      warning = 'Warning: Over 80% of budget consumed';
    }

    const result: BudgetCheckResult = {
      withinBudget,
      estimatedCost: estimate.estimatedCostUsd,
      remainingAfter: Math.max(0, remainingAfter),
      utilizationPercent: Math.round(utilizationPercent * 10) / 10
    };
    if (warning !== undefined) result.warning = warning;
    return result;
  }

  /**
   * Generate a cost report for a time period.
   */
  generateReport(options?: { since?: number; until?: number; userId?: string }): CostReport {
    const since = options?.since ?? 0;
    const until = options?.until ?? Date.now();

    const filtered = this.history.filter((r) => {
      const ts = new Date(r.timestamp).getTime();
      if (ts < since || ts > until) return false;
      if (options?.userId && r.userId !== options.userId) return false;
      return true;
    });

    const byOperation: CostReport['byOperation'] = {};
    const byModel: CostReport['byModel'] = {};
    let totalCost = 0;
    let totalTokens = 0;

    for (const record of filtered) {
      totalCost += record.costUsd;
      const tokens = record.inputTokens + record.outputTokens;
      totalTokens += tokens;

      // By operation
      if (!byOperation[record.operation]) {
        byOperation[record.operation] = {
          count: 0,
          totalTokens: 0,
          totalCostUsd: 0,
          avgCostUsd: 0
        };
      }
      byOperation[record.operation]!.count++;
      byOperation[record.operation]!.totalTokens += tokens;
      byOperation[record.operation]!.totalCostUsd += record.costUsd;
      byOperation[record.operation]!.avgCostUsd =
        byOperation[record.operation]!.totalCostUsd / byOperation[record.operation]!.count;

      // By model
      if (!byModel[record.model]) {
        byModel[record.model] = { count: 0, totalTokens: 0, totalCostUsd: 0 };
      }
      byModel[record.model]!.count++;
      byModel[record.model]!.totalTokens += tokens;
      byModel[record.model]!.totalCostUsd += record.costUsd;
    }

    return {
      totalCostUsd: Math.round(totalCost * 100_000) / 100_000,
      totalTokens,
      totalOperations: filtered.length,
      byOperation,
      byModel,
      period: {
        from: new Date(since).toISOString(),
        to: new Date(until).toISOString()
      }
    };
  }

  /**
   * Get model pricing information.
   */
  getModelPricing(model: string): ModelPricing | undefined {
    return this.modelPricing.get(model);
  }

  /**
   * Set custom model pricing.
   */
  setModelPricing(pricing: ModelPricing): void {
    this.modelPricing.set(pricing.model, pricing);
  }

  /**
   * Get all available models.
   */
  getAvailableModels(): string[] {
    return [...this.modelPricing.keys()];
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  private estimateFromHistory(operation: string, model: string): CostEstimate | null {
    // Find recent similar operations
    const similar = this.history
      .filter((r) => r.operation === operation && r.model === model && r.success)
      .slice(-20); // Last 20 matching operations

    if (similar.length < 3) return null; // Not enough data

    // Calculate averages
    const avgInput = Math.round(similar.reduce((s, r) => s + r.inputTokens, 0) / similar.length);
    const avgOutput = Math.round(similar.reduce((s, r) => s + r.outputTokens, 0) / similar.length);
    const avgCost = similar.reduce((s, r) => s + r.costUsd, 0) / similar.length;

    // Calculate confidence based on sample consistency
    const costs = similar.map((r) => r.costUsd);
    const mean = avgCost;
    const variance = costs.reduce((s, c) => s + Math.pow(c - mean, 2), 0) / costs.length;
    const stdDev = Math.sqrt(variance);
    const coeffOfVariation = mean > 0 ? stdDev / mean : 1;
    const confidence = Math.max(0.3, Math.min(0.95, 1 - coeffOfVariation));

    return {
      estimatedInputTokens: avgInput,
      estimatedOutputTokens: avgOutput,
      estimatedTotalTokens: avgInput + avgOutput,
      estimatedCostUsd: Math.round(avgCost * 100_000) / 100_000,
      confidence: Math.round(confidence * 100) / 100,
      method: 'historical'
    };
  }
}
