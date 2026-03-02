/**
 * Context Quality Analyzer
 *
 * Advanced analysis system for evaluating context unit quality and staleness.
 *
 * Features:
 * - Staleness detection based on temporal patterns
 * - Quality scoring with multiple dimensions
 * - Automated recommendations for context maintenance
 * - Decay modeling for context value over time
 *
 * Quality dimensions:
 * - Completeness: All required fields properly filled
 * - Specificity: Statement clarity and precision
 * - Evidence strength: Quality of supporting evidence
 * - Freshness: Recency and review status
 * - Relevance: Connection to active components/goals
 */

import type { ParsedContextUnit } from './io.js';

export interface QualityScore {
  overall: number; // 0-100
  completeness: number; // 0-100
  specificity: number; // 0-100
  evidenceStrength: number; // 0-100
  freshness: number; // 0-100
  relevance: number; // 0-100
  dimensions: {
    [key: string]: number;
  };
}

export interface StalenessAnalysis {
  isStale: boolean;
  staleness: number; // 0-100, higher means more stale
  daysSinceReview: number;
  recommendedAction: 'review' | 'deprecate' | 'update' | 'archive' | 'ok';
  reason: string;
  priority: 'high' | 'medium' | 'low';
}

export interface QualityReport {
  unitId: string;
  quality: QualityScore;
  staleness: StalenessAnalysis;
  recommendations: string[];
  warnings: string[];
}

export interface QualityAnalyzerOptions {
  stalenessDays?: number; // Days before context considered stale
  criticalDays?: number; // Days before requiring urgent review
  minEvidenceLength?: number;
  minStatementLength?: number;
  activeComponents?: Set<string>;
  activeGoals?: Set<string>;
}

export class ContextQualityAnalyzer {
  private readonly stalenessDays: number;
  private readonly criticalDays: number;
  private readonly minEvidenceLength: number;
  private readonly minStatementLength: number;
  private readonly activeComponents: Set<string>;
  private readonly activeGoals: Set<string>;

  constructor(options: QualityAnalyzerOptions = {}) {
    this.stalenessDays = options.stalenessDays ?? 90; // 3 months default
    this.criticalDays = options.criticalDays ?? 180; // 6 months critical
    this.minEvidenceLength = options.minEvidenceLength ?? 50;
    this.minStatementLength = options.minStatementLength ?? 20;
    this.activeComponents = options.activeComponents ?? new Set();
    this.activeGoals = options.activeGoals ?? new Set();
  }

  /**
   * Analyze a single context unit for quality and staleness
   */
  analyzeUnit(unit: ParsedContextUnit): QualityReport {
    const quality = this.calculateQualityScore(unit);
    const staleness = this.analyzeStaleness(unit);
    const recommendations = this.generateRecommendations(unit, quality, staleness);
    const warnings = this.detectWarnings(unit, quality, staleness);

    return {
      unitId: unit.id,
      quality,
      staleness,
      recommendations,
      warnings
    };
  }

  /**
   * Analyze multiple units and generate aggregate statistics
   */
  analyzeCorpus(units: ParsedContextUnit[]): {
    reports: QualityReport[];
    aggregateStats: {
      averageQuality: number;
      staleCount: number;
      needsReview: number;
      highPriority: number;
      lowQuality: number;
    };
  } {
    const reports = units.map((unit) => this.analyzeUnit(unit));

    const aggregateStats = {
      averageQuality: reports.reduce((sum, r) => sum + r.quality.overall, 0) / reports.length || 0,
      staleCount: reports.filter((r) => r.staleness.isStale).length,
      needsReview: reports.filter((r) => r.staleness.recommendedAction !== 'ok').length,
      highPriority: reports.filter((r) => r.staleness.priority === 'high').length,
      lowQuality: reports.filter((r) => r.quality.overall < 50).length
    };

    return { reports, aggregateStats };
  }

  /**
   * Calculate comprehensive quality score
   */
  private calculateQualityScore(unit: ParsedContextUnit): QualityScore {
    const completeness = this.scoreCompleteness(unit);
    const specificity = this.scoreSpecificity(unit);
    const evidenceStrength = this.scoreEvidenceStrength(unit);
    const freshness = this.scoreFreshness(unit);
    const relevance = this.scoreRelevance(unit);

    // Weighted average (can be tuned)
    const overall =
      completeness * 0.15 +
      specificity * 0.25 +
      evidenceStrength * 0.2 +
      freshness * 0.2 +
      relevance * 0.2;

    return {
      overall: Math.round(overall),
      completeness: Math.round(completeness),
      specificity: Math.round(specificity),
      evidenceStrength: Math.round(evidenceStrength),
      freshness: Math.round(freshness),
      relevance: Math.round(relevance),
      dimensions: {
        hasRationale: unit.rationale ? 100 : 0,
        hasEvidence: unit.evidence?.details ? 100 : 0,
        hasReferences: unit.source.references.length > 0 ? 100 : 0,
        hasTags: unit.tags.length > 0 ? 100 : 0,
        hasRelated: unit.related.length > 0 ? 100 : 0
      }
    };
  }

  /**
   * Score completeness (0-100)
   */
  private scoreCompleteness(unit: ParsedContextUnit): number {
    let score = 0;
    const weights = {
      id: 5,
      type: 10,
      statement: 20,
      rationale: 15,
      evidence: 15,
      references: 10,
      tags: 10,
      related: 10,
      confidence: 5
    };

    if (unit.id && unit.id !== 'CTX-XXX') score += weights.id;
    if (unit.type) score += weights.type;
    if (unit.statement && unit.statement.length >= this.minStatementLength) score += weights.statement;
    if (unit.rationale && unit.rationale.length >= this.minStatementLength) score += weights.rationale;
    if (unit.evidence?.details && unit.evidence.details.length >= this.minEvidenceLength) score += weights.evidence;
    if (unit.source.references.length > 0) score += weights.references;
    if (unit.tags.length > 0) score += weights.tags;
    if (unit.related.length > 0) score += weights.related;
    if (unit.confidence) score += weights.confidence;

    return score;
  }

  /**
   * Score specificity - how clear and precise is the statement
   */
  private scoreSpecificity(unit: ParsedContextUnit): number {
    let score = 50; // Start at midpoint

    const statement = unit.statement.toLowerCase();

    // Penalty for vague terms
    const vagueTerms = ['maybe', 'perhaps', 'possibly', 'might', 'could', 'should consider'];
    const vagueCount = vagueTerms.filter((term) => statement.includes(term)).length;
    score -= vagueCount * 10;

    // Bonus for specific technical terms, numbers, named entities
    const hasNumbers = /\d+/.test(statement);
    const hasSpecificTerms = /\b(api|database|function|class|module|component|algorithm|protocol)\b/i.test(statement);
    if (hasNumbers) score += 15;
    if (hasSpecificTerms) score += 15;

    // Length-based specificity
    const wordCount = statement.split(/\s+/).length;
    if (wordCount >= 10 && wordCount <= 50) score += 20; // Good length
    else if (wordCount < 5) score -= 20; // Too short
    else if (wordCount > 100) score -= 10; // Too verbose

    return Math.max(0, Math.min(100, score));
  }

  /**
   * Score evidence strength
   */
  private scoreEvidenceStrength(unit: ParsedContextUnit): number {
    let score = 0;

    // Evidence details
    if (unit.evidence?.details) {
      const length = unit.evidence.details.length;
      if (length >= this.minEvidenceLength) score += 30;
      if (length >= this.minEvidenceLength * 2) score += 10;
    }

    // References
    const refCount = unit.source.references.length;
    score += Math.min(30, refCount * 10);

    // Source type
    if (unit.source.type === 'observed' || unit.source.type === 'derived') score += 20;
    if (unit.source.type === 'inferred') score += 10;

    // Confidence level
    if (unit.confidence === 'high') score += 20;
    else if (unit.confidence === 'medium') score += 10;

    return Math.min(100, score);
  }

  /**
   * Score freshness based on review dates
   */
  private scoreFreshness(unit: ParsedContextUnit): number {
    const daysSinceReview = this.getDaysSinceReview(unit);

    if (daysSinceReview < 0) return 100; // Future date or no review needed yet

    if (daysSinceReview <= 30) return 100; // < 1 month: perfect
    if (daysSinceReview <= 60) return 90; // 1-2 months: excellent
    if (daysSinceReview <= 90) return 75; // 2-3 months: good
    if (daysSinceReview <= 180) return 50; // 3-6 months: moderate
    if (daysSinceReview <= 365) return 25; // 6-12 months: low
    return 10; // > 1 year: very stale
  }

  /**
   * Score relevance to active work
   */
  private scoreRelevance(unit: ParsedContextUnit): number {
    let score = 50; // Base score

    // Check if related to active components
    const componentOverlap = unit.scope.components.filter((c) => this.activeComponents.has(c)).length;
    score += componentOverlap * 15;

    // Check tags for goal references
    const goalOverlap = unit.tags.filter((tag) => {
      return Array.from(this.activeGoals).some((goal) => tag.includes(goal));
    }).length;
    score += goalOverlap * 10;

    // Deprecated units are less relevant
    if (unit.validity.state === 'deprecated') score -= 50;

    // Scoped units more relevant than global
    if (unit.scope.level !== 'global') score += 10;

    return Math.max(0, Math.min(100, score));
  }

  /**
   * Analyze staleness and recommend actions
   */
  private analyzeStaleness(unit: ParsedContextUnit): StalenessAnalysis {
    const daysSinceReview = this.getDaysSinceReview(unit);

    let isStale = false;
    let staleness = 0;
    let recommendedAction: StalenessAnalysis['recommendedAction'] = 'ok';
    let reason = 'Context is fresh and up-to-date';
    let priority: 'high' | 'medium' | 'low' = 'low';

    if (unit.validity.state === 'deprecated') {
      return {
        isStale: true,
        staleness: 100,
        daysSinceReview,
        recommendedAction: 'archive',
        reason: 'Context unit is deprecated and should be archived',
        priority: 'low'
      };
    }

    if (daysSinceReview >= this.criticalDays) {
      isStale = true;
      staleness = Math.min(100, (daysSinceReview / this.criticalDays) * 100);
      recommendedAction = 'review';
      reason = `Not reviewed in ${daysSinceReview} days (critical threshold: ${this.criticalDays} days)`;
      priority = 'high';
    } else if (daysSinceReview >= this.stalenessDays) {
      isStale = true;
      staleness = (daysSinceReview / this.stalenessDays) * 70;
      recommendedAction = 'review';
      reason = `Not reviewed in ${daysSinceReview} days (staleness threshold: ${this.stalenessDays} days)`;
      priority = 'medium';
    } else if (daysSinceReview >= this.stalenessDays * 0.75) {
      staleness = (daysSinceReview / this.stalenessDays) * 50;
      recommendedAction = 'update';
      reason = `Approaching staleness threshold (${daysSinceReview} days since last review)`;
      priority = 'low';
    }

    return {
      isStale,
      staleness: Math.round(staleness),
      daysSinceReview,
      recommendedAction,
      reason,
      priority
    };
  }

  /**
   * Generate actionable recommendations
   */
  private generateRecommendations(
    unit: ParsedContextUnit,
    quality: QualityScore,
    staleness: StalenessAnalysis
  ): string[] {
    const recommendations: string[] = [];

    // Quality-based recommendations
    if (quality.completeness < 70) {
      if (!unit.rationale || unit.rationale.length < this.minStatementLength) {
        recommendations.push('Add more detailed rationale explaining the context');
      }
      if (!unit.evidence?.details || unit.evidence.details.length < this.minEvidenceLength) {
        recommendations.push('Provide stronger evidence supporting this context');
      }
      if (unit.source.references.length === 0) {
        recommendations.push('Add references to code, docs, or decisions');
      }
      if (unit.tags.length === 0) {
        recommendations.push('Add relevant tags for better discoverability');
      }
    }

    if (quality.specificity < 60) {
      recommendations.push('Make the statement more specific with concrete details');
    }

    if (quality.relevance < 50) {
      recommendations.push('Review if this context is still relevant to active work');
    }

    // Staleness-based recommendations
    if (staleness.priority === 'high') {
      recommendations.push(`URGENT: ${staleness.reason}`);
    } else if (staleness.isStale) {
      recommendations.push(staleness.reason);
    }

    // Related context recommendations
    if (unit.related.length === 0 && unit.scope.level !== 'global') {
      recommendations.push('Consider linking to related context units');
    }

    return recommendations;
  }

  /**
   * Detect potential warnings
   */
  private detectWarnings(
    unit: ParsedContextUnit,
    quality: QualityScore,
    staleness: StalenessAnalysis
  ): string[] {
    const warnings: string[] = [];

    if (quality.overall < 40) {
      warnings.push('Low overall quality score - requires immediate attention');
    }

    if (staleness.priority === 'high') {
      warnings.push('Critical staleness detected - review urgently');
    }

    if (unit.confidence === 'low' && quality.evidenceStrength < 50) {
      warnings.push('Low confidence with weak evidence - verify or strengthen');
    }

    if (unit.validity.state === 'active' && staleness.daysSinceReview > this.criticalDays) {
      warnings.push('Active context has not been reviewed in over 6 months');
    }

    return warnings;
  }

  /**
   * Calculate days since last review
   */
  private getDaysSinceReview(unit: ParsedContextUnit): number {
    const lastReviewed = unit.last_reviewed;
    if (!lastReviewed) {
      // If never reviewed, use a very large number
      return 9999;
    }

    try {
      const reviewDate = new Date(lastReviewed);
      const now = new Date();
      const diffMs = now.getTime() - reviewDate.getTime();
      return Math.floor(diffMs / (1000 * 60 * 60 * 24));
    } catch {
      return 9999;
    }
  }
}
