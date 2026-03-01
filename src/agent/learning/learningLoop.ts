/**
 * Learning Loop — Feedback-driven model improvement pipeline.
 *
 * Features:
 *   - Outcome recording (success/failure per agent run)
 *   - Pattern extraction from successes and failures
 *   - Automatic prompt refinement based on outcomes
 *   - Model selection optimization
 *   - A/B testing for prompt variants
 *   - Performance trend analysis
 *   - Prompt effectiveness scoring
 */

import { randomUUID } from 'node:crypto';
import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('learning-loop');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface LearningOutcome {
  id: string;
  runId: string;
  tenantId: string;
  model: string;
  promptHash: string;
  promptSnippet: string;     // first 200 chars
  taskType: string;
  outcome: 'success' | 'partial_success' | 'failure';
  metrics: OutcomeMetrics;
  feedbackSignals: FeedbackSignal[];
  userRating?: number;       // 1-5 if user rated
  createdAt: string;
}

export interface OutcomeMetrics {
  durationMs: number;
  tokensUsed: number;
  stepsCompleted: number;
  totalSteps: number;
  codeQualityScore: number;    // 0-100
  testPassRate: number;        // 0-1
  compilationSuccess: boolean;
  userAcceptedChanges: boolean;
}

export interface FeedbackSignal {
  type: 'compilation_error' | 'test_failure' | 'style_violation' | 'security_issue'
    | 'performance_issue' | 'user_rejection' | 'timeout' | 'token_exceeded';
  severity: 'low' | 'medium' | 'high';
  description: string;
  count: number;
}

export interface PromptVariant {
  id: string;
  name: string;
  promptTemplate: string;
  taskType: string;
  model: string;
  performance: VariantPerformance;
  isActive: boolean;
  isControl: boolean; // A/B test control group
  createdAt: string;
  updatedAt: string;
}

export interface VariantPerformance {
  totalRuns: number;
  successRate: number;
  avgDurationMs: number;
  avgTokensUsed: number;
  avgCodeQuality: number;
  avgUserRating: number;
  ratedRuns: number;
  confidenceScore: number; // 0-1
  lastUpdated: string;
}

export interface PromptRefinement {
  id: string;
  originalPromptHash: string;
  refinedPromptTemplate: string;
  reason: string;
  improvementPrediction: number; // predicted % improvement
  basedOnOutcomes: number;
  createdAt: string;
}

export interface ModelPerformanceSummary {
  model: string;
  totalRuns: number;
  successRate: number;
  avgDuration: number;
  avgTokens: number;
  avgQuality: number;
  costEfficiency: number; // quality per token
  bestFor: string[];      // task types where this model excels
}

export interface LearningSummary {
  totalOutcomes: number;
  overallSuccessRate: number;
  modelPerformance: ModelPerformanceSummary[];
  topPatterns: ExtractedPattern[];
  activeVariants: number;
  refinementSuggestions: number;
  computedAt: string;
}

export interface ExtractedPattern {
  id: string;
  type: 'success_pattern' | 'failure_pattern' | 'optimization';
  taskType: string;
  description: string;
  frequency: number;
  impact: 'low' | 'medium' | 'high';
  suggestion: string;
}

// ---------------------------------------------------------------------------
// Learning Loop Engine
// ---------------------------------------------------------------------------

export class LearningLoop {
  private readonly outcomes: LearningOutcome[] = [];
  private readonly variants = new Map<string, PromptVariant>();
  private readonly refinements: PromptRefinement[] = [];
  private readonly patterns: ExtractedPattern[] = [];

  // ─── Outcome Recording ────────────────────────────────────────────────────

  recordOutcome(data: Omit<LearningOutcome, 'id' | 'createdAt'>): LearningOutcome {
    const outcome: LearningOutcome = {
      ...data,
      id: `outcome_${randomUUID().slice(0, 12)}`,
      createdAt: new Date().toISOString(),
    };

    this.outcomes.push(outcome);

    // Update variant performance if applicable
    for (const variant of this.variants.values()) {
      if (variant.model === data.model && variant.taskType === data.taskType && variant.isActive) {
        this.updateVariantPerformance(variant, outcome);
      }
    }

    // Keep last 100K outcomes
    if (this.outcomes.length > 100_000) {
      this.outcomes.splice(0, this.outcomes.length - 100_000);
    }

    // Auto-extract patterns every 100 outcomes
    if (this.outcomes.length % 100 === 0) {
      this.extractPatterns();
    }

    log.info('Learning outcome recorded', {
      outcomeId: outcome.id,
      model: data.model,
      taskType: data.taskType,
      outcome: data.outcome,
    });

    return outcome;
  }

  // ─── Pattern Extraction ───────────────────────────────────────────────────

  extractPatterns(): ExtractedPattern[] {
    const recentOutcomes = this.outcomes.slice(-1000);
    const newPatterns: ExtractedPattern[] = [];

    // Group by task type
    const byTaskType = new Map<string, LearningOutcome[]>();
    for (const o of recentOutcomes) {
      let list = byTaskType.get(o.taskType);
      if (!list) { list = []; byTaskType.set(o.taskType, list); }
      list.push(o);
    }

    for (const [taskType, outcomes] of byTaskType) {
      const successes = outcomes.filter(o => o.outcome === 'success');
      const failures = outcomes.filter(o => o.outcome === 'failure');
      const successRate = outcomes.length > 0 ? successes.length / outcomes.length : 0;

      // Failure pattern: common feedback signals in failures
      const failureSignals = new Map<string, number>();
      for (const failure of failures) {
        for (const signal of failure.feedbackSignals) {
          const key = `${signal.type}:${signal.severity}`;
          failureSignals.set(key, (failureSignals.get(key) ?? 0) + signal.count);
        }
      }

      for (const [signal, count] of failureSignals) {
        if (count >= 5) {
          const [type] = signal.split(':');
          newPatterns.push({
            id: `pat_${randomUUID().slice(0, 8)}`,
            type: 'failure_pattern',
            taskType,
            description: `Recurring ${type} failures in ${taskType} tasks`,
            frequency: count,
            impact: count > 20 ? 'high' : count > 10 ? 'medium' : 'low',
            suggestion: this.suggestRemediationForSignal(type!),
          });
        }
      }

      // Success pattern: common attributes of successful runs
      if (successes.length > 10) {
        const avgTokens = Math.round(successes.reduce((s, o) => s + o.metrics.tokensUsed, 0) / successes.length);
        const avgSteps = Math.round(successes.reduce((s, o) => s + o.metrics.stepsCompleted, 0) / successes.length);

        newPatterns.push({
          id: `pat_${randomUUID().slice(0, 8)}`,
          type: 'success_pattern',
          taskType,
          description: `Successful ${taskType} runs average ${avgTokens} tokens, ${avgSteps} steps`,
          frequency: successes.length,
          impact: 'medium',
          suggestion: `Optimize prompts for ${taskType} to target ~${avgTokens} tokens and ~${avgSteps} steps`,
        });
      }

      // Optimization: model efficiency analysis
      const modelGroups = new Map<string, LearningOutcome[]>();
      for (const o of outcomes) {
        let list = modelGroups.get(o.model);
        if (!list) { list = []; modelGroups.set(o.model, list); }
        list.push(o);
      }

      let bestModel = '';
      let bestEfficiency = 0;
      for (const [model, modelOutcomes] of modelGroups) {
        const modelSuccessRate = modelOutcomes.filter(o => o.outcome === 'success').length / modelOutcomes.length;
        const avgTokens = modelOutcomes.reduce((s, o) => s + o.metrics.tokensUsed, 0) / modelOutcomes.length;
        const efficiency = avgTokens > 0 ? (modelSuccessRate * 100) / (avgTokens / 1000) : 0;

        if (efficiency > bestEfficiency) {
          bestEfficiency = efficiency;
          bestModel = model;
        }
      }

      if (bestModel && successRate < 0.8) {
        newPatterns.push({
          id: `pat_${randomUUID().slice(0, 8)}`,
          type: 'optimization',
          taskType,
          description: `Model '${bestModel}' is most efficient for ${taskType} tasks`,
          frequency: outcomes.length,
          impact: 'high',
          suggestion: `Consider routing ${taskType} tasks to '${bestModel}' for better cost/quality`,
        });
      }
    }

    // Update stored patterns
    this.patterns.splice(0, this.patterns.length, ...newPatterns);
    log.info('Patterns extracted', { count: newPatterns.length });
    return newPatterns;
  }

  // ─── Prompt Variants & A/B Testing ────────────────────────────────────────

  createVariant(data: Omit<PromptVariant, 'id' | 'performance' | 'createdAt' | 'updatedAt'>): PromptVariant {
    const variant: PromptVariant = {
      ...data,
      id: `var_${randomUUID().slice(0, 8)}`,
      performance: {
        totalRuns: 0, successRate: 0, avgDurationMs: 0, avgTokensUsed: 0,
        avgCodeQuality: 0, avgUserRating: 0, ratedRuns: 0, confidenceScore: 0,
        lastUpdated: new Date().toISOString(),
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    this.variants.set(variant.id, variant);
    log.info('Prompt variant created', { variantId: variant.id, name: data.name, taskType: data.taskType });
    return variant;
  }

  /**
   * Select the best-performing variant for a given task type and model.
   * Falls back to control variant if insufficient data.
   */
  selectBestVariant(taskType: string, model: string): PromptVariant | null {
    const candidates = [...this.variants.values()].filter(
      v => v.taskType === taskType && v.model === model && v.isActive
    );

    if (candidates.length === 0) return null;

    // Need at least 20 runs for confidence
    const confident = candidates.filter(v => v.performance.totalRuns >= 20);
    if (confident.length === 0) {
      // Return control variant or random
      return candidates.find(v => v.isControl) ?? candidates[0] ?? null;
    }

    // Select by success rate, breaking ties with quality score
    confident.sort((a, b) => {
      const rateDiff = b.performance.successRate - a.performance.successRate;
      if (Math.abs(rateDiff) > 0.05) return rateDiff;
      return b.performance.avgCodeQuality - a.performance.avgCodeQuality;
    });

    return confident[0] ?? null;
  }

  // ─── Prompt Refinement ────────────────────────────────────────────────────

  suggestRefinements(taskType: string, model: string): PromptRefinement[] {
    const relevantOutcomes = this.outcomes.filter(
      o => o.taskType === taskType && o.model === model
    ).slice(-500);

    if (relevantOutcomes.length < 20) return [];

    const failures = relevantOutcomes.filter(o => o.outcome === 'failure');
    const suggestions: PromptRefinement[] = [];

    // Analyze common failure signals
    const signalCounts = new Map<string, number>();
    for (const f of failures) {
      for (const s of f.feedbackSignals) {
        signalCounts.set(s.type, (signalCounts.get(s.type) ?? 0) + s.count);
      }
    }

    for (const [signal, count] of signalCounts) {
      if (count >= 5) {
        const refinement: PromptRefinement = {
          id: `refine_${randomUUID().slice(0, 8)}`,
          originalPromptHash: failures[0]?.promptHash ?? 'unknown',
          refinedPromptTemplate: this.generateRefinedPrompt(signal),
          reason: `${count} occurrences of '${signal}' across ${failures.length} failed runs`,
          improvementPrediction: Math.min(30, Math.round(count / failures.length * 50)),
          basedOnOutcomes: relevantOutcomes.length,
          createdAt: new Date().toISOString(),
        };

        suggestions.push(refinement);
        this.refinements.push(refinement);
      }
    }

    log.info('Refinements suggested', { taskType, model, suggestions: suggestions.length });
    return suggestions;
  }

  // ─── Model Performance ────────────────────────────────────────────────────

  getModelPerformance(): ModelPerformanceSummary[] {
    const modelGroups = new Map<string, LearningOutcome[]>();
    for (const o of this.outcomes) {
      let list = modelGroups.get(o.model);
      if (!list) { list = []; modelGroups.set(o.model, list); }
      list.push(o);
    }

    const summaries: ModelPerformanceSummary[] = [];

    for (const [model, outcomes] of modelGroups) {
      const successes = outcomes.filter(o => o.outcome === 'success');
      const avgTokens = outcomes.reduce((s, o) => s + o.metrics.tokensUsed, 0) / outcomes.length;
      const avgDuration = outcomes.reduce((s, o) => s + o.metrics.durationMs, 0) / outcomes.length;
      const avgQuality = successes.length > 0
        ? successes.reduce((s, o) => s + o.metrics.codeQualityScore, 0) / successes.length
        : 0;

      // Find task types where this model is best
      const taskTypeRates = new Map<string, { successes: number; total: number }>();
      for (const o of outcomes) {
        const stats = taskTypeRates.get(o.taskType) ?? { successes: 0, total: 0 };
        stats.total++;
        if (o.outcome === 'success') stats.successes++;
        taskTypeRates.set(o.taskType, stats);
      }

      const bestFor = [...taskTypeRates.entries()]
        .filter(([, s]) => s.total >= 5 && s.successes / s.total >= 0.7)
        .map(([task]) => task);

      summaries.push({
        model,
        totalRuns: outcomes.length,
        successRate: Math.round((successes.length / outcomes.length) * 100) / 100,
        avgDuration: Math.round(avgDuration),
        avgTokens: Math.round(avgTokens),
        avgQuality: Math.round(avgQuality),
        costEfficiency: avgTokens > 0 ? Math.round((avgQuality / (avgTokens / 1000)) * 100) / 100 : 0,
        bestFor,
      });
    }

    return summaries.sort((a, b) => b.costEfficiency - a.costEfficiency);
  }

  // ─── Summary ──────────────────────────────────────────────────────────────

  getSummary(): LearningSummary {
    const successes = this.outcomes.filter(o => o.outcome === 'success');

    return {
      totalOutcomes: this.outcomes.length,
      overallSuccessRate: this.outcomes.length > 0
        ? Math.round((successes.length / this.outcomes.length) * 100) / 100
        : 0,
      modelPerformance: this.getModelPerformance(),
      topPatterns: this.patterns.slice(0, 10),
      activeVariants: [...this.variants.values()].filter(v => v.isActive).length,
      refinementSuggestions: this.refinements.length,
      computedAt: new Date().toISOString(),
    };
  }

  // ─── Internals ────────────────────────────────────────────────────────────

  private updateVariantPerformance(variant: PromptVariant, outcome: LearningOutcome): void {
    const perf = variant.performance;
    perf.totalRuns++;

    // Running averages
    const n = perf.totalRuns;
    perf.avgDurationMs = Math.round(((perf.avgDurationMs * (n - 1)) + outcome.metrics.durationMs) / n);
    perf.avgTokensUsed = Math.round(((perf.avgTokensUsed * (n - 1)) + outcome.metrics.tokensUsed) / n);
    perf.avgCodeQuality = Math.round(((perf.avgCodeQuality * (n - 1)) + outcome.metrics.codeQualityScore) / n);

    if (outcome.userRating !== undefined) {
      perf.ratedRuns++;
      perf.avgUserRating = Math.round(((perf.avgUserRating * (perf.ratedRuns - 1)) + outcome.userRating) / perf.ratedRuns * 100) / 100;
    }

    // Recalculate success rate
    const successCount = Math.round(perf.successRate * (n - 1));
    perf.successRate = Math.round(((successCount + (outcome.outcome === 'success' ? 1 : 0)) / n) * 100) / 100;

    // Confidence score (based on sample size)
    perf.confidenceScore = Math.min(1, Math.round((n / 100) * 100) / 100);

    perf.lastUpdated = new Date().toISOString();
    variant.updatedAt = new Date().toISOString();
  }

  private suggestRemediationForSignal(signalType: string): string {
    const remediations: Record<string, string> = {
      'compilation_error': 'Add explicit type checking instructions to the prompt. Include language version constraints.',
      'test_failure': 'Add test awareness: instruct the agent to run tests after code changes and fix failures.',
      'style_violation': 'Include code style guidelines in the system prompt. Reference project .editorconfig or ESLint rules.',
      'security_issue': 'Add security-aware instructions: avoid eval(), sanitize inputs, use parameterized queries.',
      'performance_issue': 'Include performance constraints: O(n) preferred, avoid nested loops, use streaming for large data.',
      'user_rejection': 'Break down tasks into smaller, reviewable chunks. Explain changes before applying them.',
      'timeout': 'Reduce task scope in the prompt. Add step limits. Consider using a faster model for simpler tasks.',
      'token_exceeded': 'Optimize prompt to be more concise. Use summarized context instead of full file contents.',
    };
    return remediations[signalType] ?? 'Review and optimize the prompt for this task type.';
  }

  private generateRefinedPrompt(signal: string): string {
    const additions: Record<string, string> = {
      'compilation_error': '\n\nIMPORTANT: Ensure all generated code compiles without errors. Check types, imports, and syntax.',
      'test_failure': '\n\nIMPORTANT: After making changes, verify that existing tests still pass. Fix any regressions.',
      'style_violation': '\n\nIMPORTANT: Follow the project code style. Use consistent indentation, naming, and formatting.',
      'security_issue': '\n\nIMPORTANT: Follow security best practices. Sanitize inputs, avoid unsafe operations, use encryption for sensitive data.',
      'timeout': '\n\nIMPORTANT: Be concise and efficient. Complete the task in minimal steps. Avoid unnecessary exploration.',
      'token_exceeded': '\n\nIMPORTANT: Be token-efficient. Summarize context, avoid repeating known information.',
    };
    return additions[signal] ?? '\n\nIMPORTANT: Focus on code quality and correctness.';
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: LearningLoop | null = null;

export function getLearningLoop(): LearningLoop {
  if (!_instance) _instance = new LearningLoop();
  return _instance;
}

export function resetLearningLoop(): void {
  _instance = null;
}
