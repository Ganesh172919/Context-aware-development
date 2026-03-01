/**
 * Agent Learning System — Continuous improvement through execution feedback.
 *
 * Pattern mining from past executions, success/failure correlation,
 * prompt template evolution, and self-optimizing agent behavior.
 */

export interface ExecutionRecord {
  readonly id: string;
  readonly agentId: string;
  readonly taskType: string;
  readonly prompt: string;
  readonly output: string;
  readonly success: boolean;
  readonly qualityScore: number; // 0-100
  readonly tokensUsed: number;
  readonly latencyMs: number;
  readonly timestamp: string;
  readonly context: Record<string, unknown>;
  readonly toolsUsed: string[];
  readonly iterationCount: number;
  readonly userFeedback?: 'positive' | 'negative' | 'neutral';
}

export interface LearnedPattern {
  readonly id: string;
  readonly taskType: string;
  readonly pattern: string;
  readonly successRate: number;
  readonly avgQualityScore: number;
  readonly avgTokensUsed: number;
  readonly avgLatencyMs: number;
  readonly sampleCount: number;
  readonly confidence: number; // 0-1
  readonly discoveredAt: string;
  readonly lastSeenAt: string;
  recommendations: string[];
}

export interface PromptTemplate {
  readonly id: string;
  readonly taskType: string;
  readonly template: string;
  readonly version: number;
  successRate: number;
  avgQuality: number;
  useCount: number;
  readonly createdAt: string;
  lastUsedAt: string;
}

export interface LearningAnalytics {
  totalExecutions: number;
  overallSuccessRate: number;
  avgQualityScore: number;
  avgTokensPerExecution: number;
  avgLatencyMs: number;
  totalPatternsLearned: number;
  topPerformingPatterns: LearnedPattern[];
  qualityTrend: Array<{ period: string; avgQuality: number }>;
  tokenEfficiencyTrend: Array<{ period: string; avgTokens: number }>;
  taskTypePerformance: Record<string, { successRate: number; avgQuality: number; count: number }>;
}

export class AgentLearningSystem {
  private readonly executions: ExecutionRecord[] = [];
  private readonly patterns: Map<string, LearnedPattern> = new Map();
  private readonly templates: Map<string, PromptTemplate[]> = new Map();
  private readonly taskTypeStats: Map<string, {
    total: number; successes: number; totalQuality: number; totalTokens: number; totalLatency: number;
  }> = new Map();

  recordExecution(record: ExecutionRecord): void {
    this.executions.push(record);

    // Update task type stats
    const stats = this.taskTypeStats.get(record.taskType) ?? {
      total: 0, successes: 0, totalQuality: 0, totalTokens: 0, totalLatency: 0,
    };
    stats.total++;
    if (record.success) stats.successes++;
    stats.totalQuality += record.qualityScore;
    stats.totalTokens += record.tokensUsed;
    stats.totalLatency += record.latencyMs;
    this.taskTypeStats.set(record.taskType, stats);

    // Mine patterns
    this.minePatterns(record);
  }

  recordFeedback(executionId: string, feedback: 'positive' | 'negative' | 'neutral'): void {
    const record = this.executions.find((e) => e.id === executionId);
    if (record) {
      (record as { userFeedback?: string }).userFeedback = feedback;
      // Reinforce or penalize associated patterns
      this.adjustPatternWeights(record, feedback);
    }
  }

  registerTemplate(template: PromptTemplate): void {
    const existing = this.templates.get(template.taskType) ?? [];
    existing.push(template);
    this.templates.set(template.taskType, existing);
  }

  getBestTemplate(taskType: string): PromptTemplate | undefined {
    const templates = this.templates.get(taskType) ?? [];
    if (templates.length === 0) return undefined;
    return templates.reduce((best, t) => {
      const score = t.successRate * 0.6 + (t.avgQuality / 100) * 0.4;
      const bestScore = best.successRate * 0.6 + (best.avgQuality / 100) * 0.4;
      return score > bestScore ? t : best;
    });
  }

  getRecommendations(taskType: string, context: Record<string, unknown>): string[] {
    const recommendations: string[] = [];

    // Pattern-based recommendations
    const relevantPatterns = [...this.patterns.values()]
      .filter((p) => p.taskType === taskType && p.confidence > 0.7)
      .sort((a, b) => b.successRate - a.successRate)
      .slice(0, 5);

    for (const pattern of relevantPatterns) {
      recommendations.push(...pattern.recommendations);
    }

    // Stats-based recommendations
    const stats = this.taskTypeStats.get(taskType);
    if (stats && stats.total > 10) {
      const successRate = stats.successes / stats.total;
      const avgTokens = stats.totalTokens / stats.total;

      if (successRate < 0.5) {
        recommendations.push('Consider breaking this task type into smaller subtasks');
      }
      if (avgTokens > 10000) {
        recommendations.push('High token usage detected — optimize prompt templates for conciseness');
      }
    }

    // Context-aware recommendations
    if (context['language'] === 'typescript' || context['language'] === 'javascript') {
      const tsPatterns = [...this.patterns.values()]
        .filter((p) => p.pattern.includes('typescript') && p.successRate > 0.8);
      if (tsPatterns.length > 0) {
        recommendations.push('Use TypeScript strict mode patterns for higher success rate');
      }
    }

    return [...new Set(recommendations)];
  }

  getAnalytics(): LearningAnalytics {
    const total = this.executions.length;
    const successes = this.executions.filter((e) => e.success).length;

    const taskTypePerformance: Record<string, { successRate: number; avgQuality: number; count: number }> = {};
    for (const [type, stats] of this.taskTypeStats) {
      taskTypePerformance[type] = {
        successRate: stats.total > 0 ? stats.successes / stats.total : 0,
        avgQuality: stats.total > 0 ? stats.totalQuality / stats.total : 0,
        count: stats.total,
      };
    }

    // Quality trend by week
    const qualityTrend = this.calculateTrend((e) => e.qualityScore, 'quality');
    const tokenTrend = this.calculateTrend((e) => e.tokensUsed, 'tokens');

    const topPatterns = [...this.patterns.values()]
      .sort((a, b) => b.successRate * b.confidence - a.successRate * a.confidence)
      .slice(0, 10);

    return {
      totalExecutions: total,
      overallSuccessRate: total > 0 ? successes / total : 0,
      avgQualityScore: total > 0
        ? this.executions.reduce((s, e) => s + e.qualityScore, 0) / total : 0,
      avgTokensPerExecution: total > 0
        ? this.executions.reduce((s, e) => s + e.tokensUsed, 0) / total : 0,
      avgLatencyMs: total > 0
        ? this.executions.reduce((s, e) => s + e.latencyMs, 0) / total : 0,
      totalPatternsLearned: this.patterns.size,
      topPerformingPatterns: topPatterns,
      qualityTrend: qualityTrend.map(([period, avg]) => ({ period, avgQuality: avg })),
      tokenEfficiencyTrend: tokenTrend.map(([period, avg]) => ({ period, avgTokens: avg })),
      taskTypePerformance,
    };
  }

  getPatterns(taskType?: string): LearnedPattern[] {
    const all = [...this.patterns.values()];
    return taskType ? all.filter((p) => p.taskType === taskType) : all;
  }

  getExecutionHistory(limit = 50, taskType?: string): ExecutionRecord[] {
    let records = [...this.executions];
    if (taskType) records = records.filter((e) => e.taskType === taskType);
    return records.slice(-limit).reverse();
  }

  optimizeTokenUsage(): Array<{ taskType: string; currentAvg: number; recommendedMax: number; savings: string }> {
    const recommendations: Array<{ taskType: string; currentAvg: number; recommendedMax: number; savings: string }> = [];

    for (const [taskType, stats] of this.taskTypeStats) {
      if (stats.total < 5) continue;
      const avgTokens = stats.totalTokens / stats.total;

      // Find the token usage of 90th percentile successful executions
      const successfulExecs = this.executions
        .filter((e) => e.taskType === taskType && e.success)
        .map((e) => e.tokensUsed)
        .sort((a, b) => a - b);

      if (successfulExecs.length < 3) continue;

      const p90Index = Math.floor(successfulExecs.length * 0.9);
      const p90Tokens = successfulExecs[p90Index] ?? avgTokens;

      if (avgTokens > p90Tokens * 1.2) {
        const savings = ((avgTokens - p90Tokens) / avgTokens * 100).toFixed(1);
        recommendations.push({
          taskType,
          currentAvg: Math.round(avgTokens),
          recommendedMax: Math.round(p90Tokens),
          savings: `${savings}%`,
        });
      }
    }

    return recommendations;
  }

  private minePatterns(record: ExecutionRecord): void {
    // Extract patterns from tools used
    const toolPattern = record.toolsUsed.sort().join('+');
    const patternKey = `${record.taskType}:${toolPattern}`;

    const existing = this.patterns.get(patternKey);
    if (existing) {
      const newSampleCount = existing.sampleCount + 1;
      const newSuccessRate = ((existing.successRate * existing.sampleCount) + (record.success ? 1 : 0)) / newSampleCount;
      const newAvgQuality = ((existing.avgQualityScore * existing.sampleCount) + record.qualityScore) / newSampleCount;
      const newAvgTokens = ((existing.avgTokensUsed * existing.sampleCount) + record.tokensUsed) / newSampleCount;
      const newAvgLatency = ((existing.avgLatencyMs * existing.sampleCount) + record.latencyMs) / newSampleCount;

      const updated: LearnedPattern = {
        ...existing,
        successRate: newSuccessRate,
        avgQualityScore: newAvgQuality,
        avgTokensUsed: newAvgTokens,
        avgLatencyMs: newAvgLatency,
        sampleCount: newSampleCount,
        confidence: Math.min(1, newSampleCount / 20),
        lastSeenAt: record.timestamp,
      };

      // Generate recommendations based on accumulated data
      updated.recommendations = this.generatePatternRecommendations(updated);
      this.patterns.set(patternKey, updated);
    } else {
      const pattern: LearnedPattern = {
        id: patternKey,
        taskType: record.taskType,
        pattern: toolPattern,
        successRate: record.success ? 1 : 0,
        avgQualityScore: record.qualityScore,
        avgTokensUsed: record.tokensUsed,
        avgLatencyMs: record.latencyMs,
        sampleCount: 1,
        confidence: 0.05,
        discoveredAt: record.timestamp,
        lastSeenAt: record.timestamp,
        recommendations: [],
      };
      this.patterns.set(patternKey, pattern);
    }
  }

  private generatePatternRecommendations(pattern: LearnedPattern): string[] {
    const recs: string[] = [];
    if (pattern.successRate > 0.9 && pattern.confidence > 0.5) {
      recs.push(`Tool combination [${pattern.pattern}] is highly effective for ${pattern.taskType}`);
    }
    if (pattern.avgTokensUsed > 8000) {
      recs.push(`Consider optimizing token usage for pattern ${pattern.pattern}`);
    }
    if (pattern.avgLatencyMs > 30000) {
      recs.push(`Pattern ${pattern.pattern} has high latency — consider parallel execution`);
    }
    return recs;
  }

  private adjustPatternWeights(record: ExecutionRecord, feedback: string): void {
    const toolPattern = record.toolsUsed.sort().join('+');
    const patternKey = `${record.taskType}:${toolPattern}`;
    const pattern = this.patterns.get(patternKey);
    if (!pattern) return;

    const adjustment = feedback === 'positive' ? 0.05 : feedback === 'negative' ? -0.05 : 0;
    const updated: LearnedPattern = {
      ...pattern,
      successRate: Math.max(0, Math.min(1, pattern.successRate + adjustment)),
    };
    this.patterns.set(patternKey, updated);
  }

  private calculateTrend(extract: (e: ExecutionRecord) => number, _label: string): Array<[string, number]> {
    const buckets = new Map<string, { sum: number; count: number }>();
    for (const exec of this.executions) {
      const week = exec.timestamp.slice(0, 10); // group by day
      const bucket = buckets.get(week) ?? { sum: 0, count: 0 };
      bucket.sum += extract(exec);
      bucket.count++;
      buckets.set(week, bucket);
    }
    return [...buckets.entries()]
      .map(([period, { sum, count }]) => [period, sum / count] as [string, number])
      .sort((a, b) => a[0].localeCompare(b[0]))
      .slice(-30);
  }
}

let _learningSystem: AgentLearningSystem | null = null;
export function getAgentLearningSystem(): AgentLearningSystem {
  if (!_learningSystem) _learningSystem = new AgentLearningSystem();
  return _learningSystem;
}
