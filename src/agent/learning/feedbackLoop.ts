/**
 * Feedback Loop — Reinforcement learning signals for agent improvement.
 *
 * Captures execution outcomes and feeds them back to improve agent behavior:
 *   - Reward/penalty signals for action outcomes
 *   - Success pattern extraction
 *   - Failure pattern detection and avoidance learning
 *   - Multi-armed bandit for strategy selection
 *   - Cumulative reward tracking per strategy/tool
 *   - Contextual feedback (what worked in similar situations)
 *
 * Usage:
 *   const feedback = getFeedbackLoop();
 *   feedback.recordOutcome({ action: 'refactor', success: true, reward: 0.8 });
 *   const best = feedback.recommendStrategy('refactor');
 */

import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('feedback-loop');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface FeedbackSignal {
  id: string;
  /** Action or strategy that was executed. */
  action: string;
  /** Category (tool, strategy, pattern, etc.). */
  category: string;
  /** Whether the outcome was successful. */
  success: boolean;
  /** Reward value (-1 to 1). Positive = good, negative = bad. */
  reward: number;
  /** Context tags for situational awareness. */
  contextTags: string[];
  /** Duration of the action in ms. */
  durationMs: number;
  /** Additional metadata. */
  metadata: Record<string, unknown>;
  /** Timestamp. */
  timestamp: string;
}

export interface ActionStats {
  action: string;
  category: string;
  totalAttempts: number;
  successes: number;
  failures: number;
  successRate: number;
  avgReward: number;
  /** Upper confidence bound (for bandit selection). */
  ucb: number;
  avgDurationMs: number;
  lastUsed: string | null;
  trend: 'improving' | 'stable' | 'declining';
}

export interface FeedbackRecommendation {
  action: string;
  confidence: number;
  avgReward: number;
  successRate: number;
  reason: string;
}

export interface PatternInsight {
  pattern: string;
  frequency: number;
  avgReward: number;
  recommendation: string;
}

// ---------------------------------------------------------------------------
// Feedback Loop
// ---------------------------------------------------------------------------

export class FeedbackLoop {
  private signals: FeedbackSignal[] = [];
  private readonly maxSignals: number;
  private _signalCounter = 0;

  constructor(options?: { maxSignals?: number }) {
    this.maxSignals = options?.maxSignals ?? 100_000;
  }

  /**
   * Record an outcome signal.
   */
  recordOutcome(input: {
    action: string;
    category?: string;
    success: boolean;
    reward: number;
    contextTags?: string[];
    durationMs?: number;
    metadata?: Record<string, unknown>;
  }): FeedbackSignal {
    const signal: FeedbackSignal = {
      id: `fb_${++this._signalCounter}`,
      action: input.action,
      category: input.category ?? 'general',
      success: input.success,
      reward: Math.max(-1, Math.min(1, input.reward)),
      contextTags: input.contextTags ?? [],
      durationMs: input.durationMs ?? 0,
      metadata: input.metadata ?? {},
      timestamp: new Date().toISOString(),
    };

    this.signals.push(signal);

    // Prune old signals
    if (this.signals.length > this.maxSignals) {
      this.signals = this.signals.slice(-this.maxSignals);
    }

    log.debug('Feedback recorded', {
      action: signal.action,
      success: signal.success,
      reward: signal.reward,
    });

    return signal;
  }

  /**
   * Get statistics for a specific action.
   */
  getActionStats(action: string): ActionStats {
    const matching = this.signals.filter((s) => s.action === action);
    return this.computeStats(action, matching);
  }

  /**
   * Get statistics for all actions.
   */
  getAllStats(): ActionStats[] {
    const byAction = new Map<string, FeedbackSignal[]>();
    for (const signal of this.signals) {
      const list = byAction.get(signal.action) ?? [];
      list.push(signal);
      byAction.set(signal.action, list);
    }

    return [...byAction.entries()].map(([action, signals]) =>
      this.computeStats(action, signals),
    );
  }

  /**
   * Recommend the best strategy using multi-armed bandit (UCB1).
   */
  recommendStrategy(
    category: string,
    contextTags?: string[],
  ): FeedbackRecommendation[] {
    // Group by action within the category
    const byAction = new Map<string, FeedbackSignal[]>();
    for (const signal of this.signals) {
      if (signal.category !== category) continue;

      // If context tags provided, boost relevance of matching signals
      const list = byAction.get(signal.action) ?? [];
      list.push(signal);
      byAction.set(signal.action, list);
    }

    if (byAction.size === 0) {
      return [];
    }

    const totalTrials = this.signals.filter((s) => s.category === category).length;
    const recommendations: FeedbackRecommendation[] = [];

    for (const [action, signals] of byAction) {
      const avgReward = signals.reduce((sum, s) => sum + s.reward, 0) / signals.length;
      const successRate = signals.filter((s) => s.success).length / signals.length;

      // UCB1 score for exploration/exploitation balance
      const exploration = Math.sqrt((2 * Math.log(totalTrials)) / signals.length);
      const ucb = avgReward + exploration;

      // Context relevance bonus
      let contextBonus = 0;
      if (contextTags && contextTags.length > 0) {
        const contextMatches = signals.filter((s) =>
          contextTags.some((t) => s.contextTags.includes(t)),
        );
        if (contextMatches.length > 0) {
          contextBonus = contextMatches.reduce((sum, s) => sum + s.reward, 0)
            / contextMatches.length * 0.2;
        }
      }

      const confidence = Math.min(1, (ucb + contextBonus + 1) / 2); // Normalize to 0-1

      let reason: string;
      if (signals.length < 5) {
        reason = 'Exploration — limited data, worth trying';
      } else if (successRate > 0.8) {
        reason = `High success rate (${Math.round(successRate * 100)}%)`;
      } else if (avgReward > 0.5) {
        reason = `Strong average reward (${avgReward.toFixed(2)})`;
      } else {
        reason = `UCB1 score: ${ucb.toFixed(3)}`;
      }

      recommendations.push({
        action,
        confidence,
        avgReward,
        successRate,
        reason,
      });
    }

    // Sort by confidence (descending)
    recommendations.sort((a, b) => b.confidence - a.confidence);
    return recommendations;
  }

  /**
   * Extract common success/failure patterns.
   */
  extractPatterns(category?: string): PatternInsight[] {
    const filtered = category
      ? this.signals.filter((s) => s.category === category)
      : this.signals;

    if (filtered.length < 10) return [];

    // Group by context tag combinations
    const tagPatterns = new Map<string, { count: number; totalReward: number }>();
    for (const signal of filtered) {
      for (const tag of signal.contextTags) {
        const existing = tagPatterns.get(tag) ?? { count: 0, totalReward: 0 };
        existing.count++;
        existing.totalReward += signal.reward;
        tagPatterns.set(tag, existing);
      }
    }

    const insights: PatternInsight[] = [];
    for (const [pattern, data] of tagPatterns) {
      if (data.count < 3) continue;

      const avgReward = data.totalReward / data.count;
      let recommendation: string;

      if (avgReward > 0.5) {
        recommendation = 'Strong positive pattern — continue using';
      } else if (avgReward > 0) {
        recommendation = 'Mildly positive — use with caution';
      } else if (avgReward > -0.3) {
        recommendation = 'Neutral/weak — consider alternatives';
      } else {
        recommendation = 'Negative pattern — avoid or rethink approach';
      }

      insights.push({
        pattern,
        frequency: data.count,
        avgReward,
        recommendation,
      });
    }

    insights.sort((a, b) => b.avgReward - a.avgReward);
    return insights;
  }

  /**
   * Get the learning curve data (cumulative reward over time).
   */
  getLearningCurve(
    action: string,
    windowSize: number = 10,
  ): Array<{ window: number; avgReward: number; successRate: number }> {
    const matching = this.signals.filter((s) => s.action === action);
    const curve: Array<{ window: number; avgReward: number; successRate: number }> = [];

    for (let i = 0; i < matching.length; i += windowSize) {
      const window = matching.slice(i, i + windowSize);
      if (window.length === 0) break;

      curve.push({
        window: Math.floor(i / windowSize),
        avgReward: window.reduce((sum, s) => sum + s.reward, 0) / window.length,
        successRate: window.filter((s) => s.success).length / window.length,
      });
    }

    return curve;
  }

  /**
   * Decay old signals (reduce their influence over time).
   */
  applyDecay(decayFactor: number = 0.95, olderThanMs: number = 24 * 60 * 60 * 1000): number {
    const cutoff = Date.now() - olderThanMs;
    let decayed = 0;

    for (const signal of this.signals) {
      if (new Date(signal.timestamp).getTime() < cutoff) {
        signal.reward *= decayFactor;
        decayed++;
      }
    }

    if (decayed > 0) {
      log.debug('Feedback decay applied', { decayed, factor: decayFactor });
    }

    return decayed;
  }

  /**
   * Clear all feedback data.
   */
  clear(): void {
    this.signals = [];
    this._signalCounter = 0;
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  private computeStats(action: string, signals: FeedbackSignal[]): ActionStats {
    if (signals.length === 0) {
      return {
        action,
        category: 'unknown',
        totalAttempts: 0,
        successes: 0,
        failures: 0,
        successRate: 0,
        avgReward: 0,
        ucb: Infinity,
        avgDurationMs: 0,
        lastUsed: null,
        trend: 'stable',
      };
    }

    const successes = signals.filter((s) => s.success).length;
    const avgReward = signals.reduce((sum, s) => sum + s.reward, 0) / signals.length;
    const avgDuration = signals.reduce((sum, s) => sum + s.durationMs, 0) / signals.length;
    const totalTrials = this.signals.length;

    // UCB1
    const exploration = Math.sqrt((2 * Math.log(totalTrials + 1)) / signals.length);
    const ucb = avgReward + exploration;

    // Trend: compare recent half vs older half
    const mid = Math.floor(signals.length / 2);
    let trend: 'improving' | 'stable' | 'declining' = 'stable';
    if (signals.length >= 10) {
      const oldAvg = signals.slice(0, mid).reduce((s, x) => s + x.reward, 0) / mid;
      const newAvg = signals.slice(mid).reduce((s, x) => s + x.reward, 0) / (signals.length - mid);
      if (newAvg > oldAvg + 0.1) trend = 'improving';
      else if (newAvg < oldAvg - 0.1) trend = 'declining';
    }

    return {
      action,
      category: signals[0]!.category,
      totalAttempts: signals.length,
      successes,
      failures: signals.length - successes,
      successRate: successes / signals.length,
      avgReward,
      ucb,
      avgDurationMs: Math.round(avgDuration),
      lastUsed: signals[signals.length - 1]!.timestamp,
      trend,
    };
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: FeedbackLoop | null = null;

export function getFeedbackLoop(): FeedbackLoop {
  if (!_instance) {
    _instance = new FeedbackLoop();
  }
  return _instance;
}

export function resetFeedbackLoop(): void {
  if (_instance) {
    _instance.clear();
    _instance = null;
  }
}
