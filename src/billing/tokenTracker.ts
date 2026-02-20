/**
 * AI Token Tracker
 *
 * Tracks token consumption across LLM providers for billing and analytics.
 *
 * Features:
 *  - Per-user, per-project, per-model tracking
 *  - Billing-period bucket aggregation
 *  - Cost estimation based on provider pricing
 *  - Budget enforcement with warnings and hard limits
 *  - Historical usage queries
 */
import { z } from 'zod';
import { BillingError, ErrorCode } from '../core/errors/appError.js';
import { createLogger } from '../core/logging/logger.js';

const log = createLogger('token-tracker');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export const TokenUsageEventSchema = z.object({
  id: z.string(),
  userId: z.string(),
  projectId: z.string().optional(),
  runId: z.string().optional(),
  provider: z.enum(['openai', 'anthropic', 'google', 'local']),
  model: z.string(),
  operation: z.enum(['agent_run', 'context_package', 'semantic_search', 'completion', 'embedding']),
  inputTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
  totalTokens: z.number().int().min(0),
  estimatedCostCents: z.number().min(0),
  durationMs: z.number().int().min(0).optional(),
  timestamp: z.string().datetime(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export type TokenUsageEvent = z.infer<typeof TokenUsageEventSchema>;

export interface TokenBudget {
  maxTokensPerMonth: number;
  maxCostCentsPerMonth: number;
  warnAtPercent: number;
}

export interface UsageSummary {
  totalInputTokens: number;
  totalOutputTokens: number;
  totalTokens: number;
  totalCostCents: number;
  eventCount: number;
  byModel: Record<string, { tokens: number; costCents: number; count: number }>;
  byOperation: Record<string, { tokens: number; costCents: number; count: number }>;
  period: { start: string; end: string };
}

// ---------------------------------------------------------------------------
// Provider pricing (per 1M tokens, in cents)
// ---------------------------------------------------------------------------

const PROVIDER_PRICING: Record<string, { inputPer1M: number; outputPer1M: number }> = {
  // OpenAI
  'gpt-4o': { inputPer1M: 250, outputPer1M: 1000 },
  'gpt-4o-mini': { inputPer1M: 15, outputPer1M: 60 },
  'gpt-4-turbo': { inputPer1M: 1000, outputPer1M: 3000 },
  'gpt-3.5-turbo': { inputPer1M: 50, outputPer1M: 150 },

  // Anthropic
  'claude-3.5-sonnet': { inputPer1M: 300, outputPer1M: 1500 },
  'claude-3-haiku': { inputPer1M: 25, outputPer1M: 125 },
  'claude-3-opus': { inputPer1M: 1500, outputPer1M: 7500 },

  // Google
  'gemini-pro': { inputPer1M: 50, outputPer1M: 150 },
  'gemini-1.5-pro': { inputPer1M: 125, outputPer1M: 500 },
  'gemini-1.5-flash': { inputPer1M: 8, outputPer1M: 30 },

  // Default fallback
  '_default': { inputPer1M: 100, outputPer1M: 300 },
};

function estimateCostCents(model: string, inputTokens: number, outputTokens: number): number {
  const pricing = PROVIDER_PRICING[model] ?? PROVIDER_PRICING['_default']!;
  const inputCost = (inputTokens / 1_000_000) * pricing.inputPer1M;
  const outputCost = (outputTokens / 1_000_000) * pricing.outputPer1M;
  return Math.round((inputCost + outputCost) * 100) / 100;
}

// ---------------------------------------------------------------------------
// Token Tracker
// ---------------------------------------------------------------------------

export class TokenTracker {
  private events: TokenUsageEvent[] = [];
  private budgets: Map<string, TokenBudget> = new Map();
  private eventCounter = 0;

  /**
   * Record a new token usage event.
   */
  recordUsage(input: Omit<TokenUsageEvent, 'id' | 'timestamp' | 'estimatedCostCents' | 'totalTokens'>): TokenUsageEvent {
    const totalTokens = input.inputTokens + input.outputTokens;
    const estimatedCostCents = estimateCostCents(input.model, input.inputTokens, input.outputTokens);

    const event: TokenUsageEvent = {
      ...input,
      id: `tok_${Date.now()}_${++this.eventCounter}`,
      totalTokens,
      estimatedCostCents,
      timestamp: new Date().toISOString(),
    };

    this.events.push(event);

    log.debug('Token usage recorded', {
      eventId: event.id,
      userId: event.userId,
      model: event.model,
      tokens: totalTokens,
      costCents: estimatedCostCents,
    });

    // Check budget
    this.checkBudgetWarnings(event.userId);

    return event;
  }

  /**
   * Set a budget for a user.
   */
  setBudget(userId: string, budget: TokenBudget): void {
    this.budgets.set(userId, budget);
  }

  /**
   * Check if user is within budget. Throws if hard limit exceeded.
   */
  checkBudget(userId: string): { withinBudget: boolean; usagePercent: number; warning?: string } {
    const budget = this.budgets.get(userId);
    if (!budget) return { withinBudget: true, usagePercent: 0 };

    const summary = this.getMonthSummary(userId);
    const tokenPercent = budget.maxTokensPerMonth > 0
      ? (summary.totalTokens / budget.maxTokensPerMonth) * 100
      : 0;
    const costPercent = budget.maxCostCentsPerMonth > 0
      ? (summary.totalCostCents / budget.maxCostCentsPerMonth) * 100
      : 0;
    const usagePercent = Math.max(tokenPercent, costPercent);

    if (usagePercent >= 100) {
      return {
        withinBudget: false,
        usagePercent,
        warning: `Token budget exceeded (${usagePercent.toFixed(1)}% used)`,
      };
    }

    if (usagePercent >= budget.warnAtPercent) {
      return {
        withinBudget: true,
        usagePercent,
        warning: `Approaching token budget limit (${usagePercent.toFixed(1)}% used)`,
      };
    }

    return { withinBudget: true, usagePercent };
  }

  /**
   * Enforce budget — throws BillingError if exceeded.
   */
  enforceBudget(userId: string): void {
    const result = this.checkBudget(userId);
    if (!result.withinBudget) {
      throw new BillingError('Token budget exceeded for this billing period', {
        code: ErrorCode.USAGE_LIMIT_REACHED,
        details: { usagePercent: result.usagePercent },
      });
    }
  }

  /**
   * Get usage summary for current month.
   */
  getMonthSummary(userId: string, month?: Date): UsageSummary {
    const now = month ?? new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);

    return this.getSummary(userId, start, end);
  }

  /**
   * Get usage summary for a date range.
   */
  getSummary(userId: string, start: Date, end: Date): UsageSummary {
    const filtered = this.events.filter((e) => {
      if (e.userId !== userId) return false;
      const ts = new Date(e.timestamp);
      return ts >= start && ts <= end;
    });

    const byModel: Record<string, { tokens: number; costCents: number; count: number }> = {};
    const byOperation: Record<string, { tokens: number; costCents: number; count: number }> = {};

    let totalInputTokens = 0;
    let totalOutputTokens = 0;
    let totalCostCents = 0;

    for (const event of filtered) {
      totalInputTokens += event.inputTokens;
      totalOutputTokens += event.outputTokens;
      totalCostCents += event.estimatedCostCents;

      // By model
      if (!byModel[event.model]) {
        byModel[event.model] = { tokens: 0, costCents: 0, count: 0 };
      }
      byModel[event.model]!.tokens += event.totalTokens;
      byModel[event.model]!.costCents += event.estimatedCostCents;
      byModel[event.model]!.count += 1;

      // By operation
      if (!byOperation[event.operation]) {
        byOperation[event.operation] = { tokens: 0, costCents: 0, count: 0 };
      }
      byOperation[event.operation]!.tokens += event.totalTokens;
      byOperation[event.operation]!.costCents += event.estimatedCostCents;
      byOperation[event.operation]!.count += 1;
    }

    return {
      totalInputTokens,
      totalOutputTokens,
      totalTokens: totalInputTokens + totalOutputTokens,
      totalCostCents: Math.round(totalCostCents * 100) / 100,
      eventCount: filtered.length,
      byModel,
      byOperation,
      period: { start: start.toISOString(), end: end.toISOString() },
    };
  }

  /**
   * Get recent usage events.
   */
  getRecentEvents(userId: string, limit = 50): TokenUsageEvent[] {
    return this.events
      .filter((e) => e.userId === userId)
      .slice(-limit)
      .reverse();
  }

  /**
   * Get daily breakdown for the current month.
   */
  getDailyBreakdown(userId: string, month?: Date): Array<{
    date: string;
    tokens: number;
    costCents: number;
    events: number;
  }> {
    const now = month ?? new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);

    const days: Map<string, { tokens: number; costCents: number; events: number }> = new Map();

    for (const event of this.events) {
      if (event.userId !== userId) continue;
      const ts = new Date(event.timestamp);
      if (ts < start || ts > end) continue;

      const dateKey = ts.toISOString().slice(0, 10);
      const existing = days.get(dateKey) ?? { tokens: 0, costCents: 0, events: 0 };
      existing.tokens += event.totalTokens;
      existing.costCents += event.estimatedCostCents;
      existing.events += 1;
      days.set(dateKey, existing);
    }

    return Array.from(days.entries())
      .map(([date, data]) => ({ date, ...data }))
      .sort((a, b) => a.date.localeCompare(b.date));
  }

  /**
   * Total events count.
   */
  get totalEvents(): number {
    return this.events.length;
  }

  // -------------------------------------------------------------------------
  // Internal
  // -------------------------------------------------------------------------

  private checkBudgetWarnings(userId: string): void {
    const result = this.checkBudget(userId);
    if (result.warning) {
      log.warn(result.warning, { userId, usagePercent: result.usagePercent });
    }
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: TokenTracker | null = null;

export function getTokenTracker(): TokenTracker {
  if (!_instance) {
    _instance = new TokenTracker();
  }
  return _instance;
}

export function resetTokenTracker(): void {
  _instance = null;
}

// ---------------------------------------------------------------------------
// Utility: Estimate cost for a hypothetical operation
// ---------------------------------------------------------------------------

export function estimateOperationCost(
  model: string,
  estimatedInputTokens: number,
  estimatedOutputTokens: number,
): { totalTokens: number; estimatedCostCents: number } {
  const totalTokens = estimatedInputTokens + estimatedOutputTokens;
  const cost = estimateCostCents(model, estimatedInputTokens, estimatedOutputTokens);
  return { totalTokens, estimatedCostCents: cost };
}
