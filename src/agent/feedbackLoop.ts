/**
 * Feedback Loop — Self-improvement mechanism for the AI agent.
 *
 * Records generation outcomes and learns from successes/failures:
 *   - Tracks generation results (success, failure, revision count)
 *   - Identifies common error patterns and successful strategies
 *   - Adjusts planner parameters based on historical performance
 *   - Persists learnings for cross-session improvement
 *
 * Usage:
 *   const loop = new FeedbackLoop();
 *   loop.recordOutcome({ generationId: '...', success: true, score: 85, ... });
 *   const insights = loop.getInsights();
 */

import { createLogger } from '../core/logging/logger.js';
import { getEventBus, type BaseEvent } from '../core/events/eventBus.js';

const log = createLogger('feedback-loop');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type OutcomeStatus = 'success' | 'partial' | 'failure' | 'timeout' | 'cancelled';

export interface GenerationOutcome {
  generationId: string;
  taskTitle: string;
  strategy: string;
  moduleKind: string;
  status: OutcomeStatus;
  qualityScore: number;
  revisionCount: number;
  totalTokensUsed: number;
  durationMs: number;
  violations: string[];
  errorPatterns: string[];
  successfulPatterns: string[];
  timestamp: string;
}

export interface PatternFrequency {
  pattern: string;
  occurrences: number;
  lastSeen: string;
  associatedOutcome: OutcomeStatus;
}

export interface StrategyPerformance {
  strategy: string;
  totalUses: number;
  successCount: number;
  avgScore: number;
  avgTokens: number;
  avgDurationMs: number;
  successRate: number;
}

export interface FeedbackInsights {
  totalOutcomes: number;
  successRate: number;
  avgQualityScore: number;
  avgRevisions: number;
  avgTokensPerGeneration: number;
  topErrorPatterns: PatternFrequency[];
  topSuccessPatterns: PatternFrequency[];
  strategyPerformance: StrategyPerformance[];
  recommendations: string[];
  generatedAt: string;
}

export interface PlannerAdjustment {
  parameter: string;
  previousValue: number;
  newValue: number;
  reason: string;
}

export interface FeedbackLoopConfig {
  maxHistorySize?: number;
  learningRate?: number;
  minSamplesForAdjustment?: number;
  adjustmentInterval?: number;
}

export interface FeedbackEvent extends BaseEvent {
  generationId: string;
  status: OutcomeStatus;
  qualityScore: number;
  adjustmentsApplied: number;
}

// ---------------------------------------------------------------------------
// Default configuration
// ---------------------------------------------------------------------------

const DEFAULT_CONFIG: Required<FeedbackLoopConfig> = {
  maxHistorySize: 500,
  learningRate: 0.1,
  minSamplesForAdjustment: 5,
  adjustmentInterval: 10
};

// ---------------------------------------------------------------------------
// Feedback Loop implementation
// ---------------------------------------------------------------------------

export class FeedbackLoop {
  private readonly config: Required<FeedbackLoopConfig>;
  private readonly history: GenerationOutcome[] = [];
  private readonly errorPatterns = new Map<string, PatternFrequency>();
  private readonly successPatterns = new Map<string, PatternFrequency>();
  private readonly strategyStats = new Map<
    string,
    {
      totalUses: number;
      successCount: number;
      totalScore: number;
      totalTokens: number;
      totalDurationMs: number;
    }
  >();
  private adjustmentHistory: PlannerAdjustment[] = [];
  private outcomesSinceLastAdjustment = 0;

  constructor(config?: FeedbackLoopConfig) {
    this.config = {
      maxHistorySize: config?.maxHistorySize ?? DEFAULT_CONFIG.maxHistorySize,
      learningRate: config?.learningRate ?? DEFAULT_CONFIG.learningRate,
      minSamplesForAdjustment:
        config?.minSamplesForAdjustment ?? DEFAULT_CONFIG.minSamplesForAdjustment,
      adjustmentInterval: config?.adjustmentInterval ?? DEFAULT_CONFIG.adjustmentInterval
    };
    log.info('Feedback loop initialized', { config: this.config });
  }

  // -------------------------------------------------------------------------
  // Recording outcomes
  // -------------------------------------------------------------------------

  /**
   * Record a generation outcome for learning.
   */
  recordOutcome(outcome: GenerationOutcome): PlannerAdjustment[] {
    // Add to history (with cap)
    this.history.push(outcome);
    if (this.history.length > this.config.maxHistorySize) {
      this.history.shift();
    }

    // Track error patterns
    for (const pattern of outcome.errorPatterns) {
      const existing = this.errorPatterns.get(pattern);
      if (existing) {
        existing.occurrences++;
        existing.lastSeen = outcome.timestamp;
      } else {
        this.errorPatterns.set(pattern, {
          pattern,
          occurrences: 1,
          lastSeen: outcome.timestamp,
          associatedOutcome: outcome.status
        });
      }
    }

    // Track success patterns
    for (const pattern of outcome.successfulPatterns) {
      const existing = this.successPatterns.get(pattern);
      if (existing) {
        existing.occurrences++;
        existing.lastSeen = outcome.timestamp;
      } else {
        this.successPatterns.set(pattern, {
          pattern,
          occurrences: 1,
          lastSeen: outcome.timestamp,
          associatedOutcome: 'success'
        });
      }
    }

    // Track strategy performance
    const stats = this.strategyStats.get(outcome.strategy) ?? {
      totalUses: 0,
      successCount: 0,
      totalScore: 0,
      totalTokens: 0,
      totalDurationMs: 0
    };
    stats.totalUses++;
    if (outcome.status === 'success') stats.successCount++;
    stats.totalScore += outcome.qualityScore;
    stats.totalTokens += outcome.totalTokensUsed;
    stats.totalDurationMs += outcome.durationMs;
    this.strategyStats.set(outcome.strategy, stats);

    // Check if adjustments should be computed
    this.outcomesSinceLastAdjustment++;
    let adjustments: PlannerAdjustment[] = [];

    if (
      this.outcomesSinceLastAdjustment >= this.config.adjustmentInterval &&
      this.history.length >= this.config.minSamplesForAdjustment
    ) {
      adjustments = this.computeAdjustments();
      this.adjustmentHistory.push(...adjustments);
      this.outcomesSinceLastAdjustment = 0;
    }

    // Emit event
    this.emitFeedbackEvent(
      outcome.generationId,
      outcome.status,
      outcome.qualityScore,
      adjustments.length
    );

    log.info('Outcome recorded', {
      generationId: outcome.generationId,
      status: outcome.status,
      score: outcome.qualityScore,
      adjustmentsComputed: adjustments.length
    });

    return adjustments;
  }

  // -------------------------------------------------------------------------
  // Insights
  // -------------------------------------------------------------------------

  /**
   * Generate insights from historical data.
   */
  getInsights(): FeedbackInsights {
    const total = this.history.length;
    if (total === 0) {
      return {
        totalOutcomes: 0,
        successRate: 0,
        avgQualityScore: 0,
        avgRevisions: 0,
        avgTokensPerGeneration: 0,
        topErrorPatterns: [],
        topSuccessPatterns: [],
        strategyPerformance: [],
        recommendations: ['No data yet — run some generations'],
        generatedAt: new Date().toISOString()
      };
    }

    const successes = this.history.filter((o) => o.status === 'success').length;
    const avgScore = this.history.reduce((sum, o) => sum + o.qualityScore, 0) / total;
    const avgRevisions = this.history.reduce((sum, o) => sum + o.revisionCount, 0) / total;
    const avgTokens = this.history.reduce((sum, o) => sum + o.totalTokensUsed, 0) / total;

    const topErrors = [...this.errorPatterns.values()]
      .sort((a, b) => b.occurrences - a.occurrences)
      .slice(0, 10);

    const topSuccess = [...this.successPatterns.values()]
      .sort((a, b) => b.occurrences - a.occurrences)
      .slice(0, 10);

    const strategyPerf: StrategyPerformance[] = [];
    for (const [strategy, stats] of this.strategyStats) {
      strategyPerf.push({
        strategy,
        totalUses: stats.totalUses,
        successCount: stats.successCount,
        avgScore: Math.round(stats.totalScore / stats.totalUses),
        avgTokens: Math.round(stats.totalTokens / stats.totalUses),
        avgDurationMs: Math.round(stats.totalDurationMs / stats.totalUses),
        successRate: stats.totalUses > 0 ? stats.successCount / stats.totalUses : 0
      });
    }

    const recommendations = this.generateRecommendations(
      successes / total,
      avgScore,
      avgRevisions,
      topErrors
    );

    return {
      totalOutcomes: total,
      successRate: successes / total,
      avgQualityScore: Math.round(avgScore),
      avgRevisions: Math.round(avgRevisions * 10) / 10,
      avgTokensPerGeneration: Math.round(avgTokens),
      topErrorPatterns: topErrors,
      topSuccessPatterns: topSuccess,
      strategyPerformance: strategyPerf,
      recommendations,
      generatedAt: new Date().toISOString()
    };
  }

  /**
   * Get adjustment history.
   */
  getAdjustmentHistory(): PlannerAdjustment[] {
    return [...this.adjustmentHistory];
  }

  /**
   * Get metrics summary.
   */
  getMetrics() {
    return {
      totalOutcomes: this.history.length,
      uniqueErrorPatterns: this.errorPatterns.size,
      uniqueSuccessPatterns: this.successPatterns.size,
      strategiesTracked: this.strategyStats.size,
      totalAdjustments: this.adjustmentHistory.length
    };
  }

  /**
   * Clear all history and reset counters.
   */
  reset(): void {
    this.history.length = 0;
    this.errorPatterns.clear();
    this.successPatterns.clear();
    this.strategyStats.clear();
    this.adjustmentHistory = [];
    this.outcomesSinceLastAdjustment = 0;
    log.info('Feedback loop reset');
  }

  // -------------------------------------------------------------------------
  // Private: Adjustment computation
  // -------------------------------------------------------------------------

  private computeAdjustments(): PlannerAdjustment[] {
    const adjustments: PlannerAdjustment[] = [];
    const recentWindow = Math.min(this.history.length, 20);
    const recent = this.history.slice(-recentWindow);

    const avgScore = recent.reduce((s, o) => s + o.qualityScore, 0) / recentWindow;
    const avgRevisions = recent.reduce((s, o) => s + o.revisionCount, 0) / recentWindow;
    const successRate = recent.filter((o) => o.status === 'success').length / recentWindow;

    // Adjust quality threshold if too many failures
    if (successRate < 0.5 && avgScore < 60) {
      adjustments.push({
        parameter: 'minQualityScore',
        previousValue: 70,
        newValue: Math.max(50, Math.round(70 - (1 - successRate) * 20 * this.config.learningRate)),
        reason: `Low success rate (${(successRate * 100).toFixed(0)}%) — lowering quality threshold to reduce retries`
      });
    }

    // Increase max iterations if revisions are high but eventually succeed
    if (avgRevisions > 3 && successRate > 0.6) {
      adjustments.push({
        parameter: 'maxIterations',
        previousValue: 5,
        newValue: Math.min(10, Math.round(5 + avgRevisions * this.config.learningRate)),
        reason: `High revision count (avg: ${avgRevisions.toFixed(1)}) but good eventual success — increasing max iterations`
      });
    }

    // Adjust token budget based on actual usage
    const avgTokens = recent.reduce((s, o) => s + o.totalTokensUsed, 0) / recentWindow;
    if (avgTokens > 40000) {
      adjustments.push({
        parameter: 'maxTokenBudget',
        previousValue: 50000,
        newValue: Math.round(avgTokens * 1.3),
        reason: `Average token usage (${Math.round(avgTokens).toLocaleString()}) approaching budget — adjusting upward`
      });
    } else if (avgTokens < 10000) {
      adjustments.push({
        parameter: 'maxTokenBudget',
        previousValue: 50000,
        newValue: Math.max(20000, Math.round(avgTokens * 2.5)),
        reason: `Low average token usage (${Math.round(avgTokens).toLocaleString()}) — reducing budget for cost efficiency`
      });
    }

    if (adjustments.length > 0) {
      log.info('Planner adjustments computed', {
        adjustmentCount: adjustments.length,
        recentSuccessRate: successRate,
        recentAvgScore: avgScore
      });
    }

    return adjustments;
  }

  // -------------------------------------------------------------------------
  // Private: Recommendations
  // -------------------------------------------------------------------------

  private generateRecommendations(
    successRate: number,
    avgScore: number,
    avgRevisions: number,
    topErrors: PatternFrequency[]
  ): string[] {
    const recs: string[] = [];

    if (successRate < 0.5) {
      recs.push(
        'Critical: Success rate below 50%. Review task decomposition quality and tool availability.'
      );
    }
    if (avgScore < 60) {
      recs.push(
        'Quality scores are low. Consider adding more specific context to generation requests.'
      );
    }
    if (avgRevisions > 3) {
      recs.push(
        'Excessive revision cycles. Consider stricter upfront validation before generation.'
      );
    }
    if (topErrors.length > 0) {
      const topError = topErrors[0]!;
      recs.push(
        `Most common error: "${topError.pattern}" (${topError.occurrences} occurrences). Add a targeted mitigation.`
      );
    }
    if (successRate > 0.9 && avgScore > 85) {
      recs.push('Excellent performance! Consider reducing token budget for cost savings.');
    }
    if (recs.length === 0) {
      recs.push('Performance is healthy. Continue monitoring for regressions.');
    }

    return recs;
  }

  // -------------------------------------------------------------------------
  // Private: Events
  // -------------------------------------------------------------------------

  private emitFeedbackEvent(
    generationId: string,
    status: OutcomeStatus,
    qualityScore: number,
    adjustmentsApplied: number
  ): void {
    try {
      const bus = getEventBus();
      bus.emitSync('feedback-loop.outcome', {
        timestamp: new Date().toISOString(),
        generationId,
        status,
        qualityScore,
        adjustmentsApplied
      } as FeedbackEvent);
    } catch {
      /* Event bus may not be initialized */
    }
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: FeedbackLoop | null = null;

export function getFeedbackLoop(config?: FeedbackLoopConfig): FeedbackLoop {
  if (!_instance) _instance = new FeedbackLoop(config);
  return _instance;
}

export function resetFeedbackLoop(): void {
  _instance = null;
}
