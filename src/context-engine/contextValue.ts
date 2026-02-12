import { createHash } from 'node:crypto';
import { canonicalizeRetrievalText, precomputeRetrievalHaystacks } from './retrieval.js';
import { computeContextReview } from './contextReview.js';
import type { ParsedContextUnit } from './io.js';
import type { RetrievalFeedbackEvent } from '../runtime/feedbackStore.js';

export type ContextValueScoreBreakdown = {
  accepted_feedback_count: number;
  rejected_feedback_count: number;
  feedback_events_with_unit: number;
  acceptance_frequency: number;
  active_goal_links: number;
  days_overdue: number;
  acceptance_component: number;
  goal_component: number;
  overdue_penalty: number;
  rejection_penalty: number;
};

export type ContextValueUnitScore = {
  id: string;
  type: ParsedContextUnit['type'];
  scope_level: ParsedContextUnit['scope']['level'];
  validity_state: ParsedContextUnit['validity']['state'];
  statement: string;
  value_score: number;
  breakdown: ContextValueScoreBreakdown;
};

export type ContextValueScoreReport = {
  today: string;
  total_units: number;
  feedback_events: number;
  active_goal_count: number;
  scored_units: ContextValueUnitScore[];
};

export type ContextPortfolioDuplicateCluster = {
  hash: string;
  ids: string[];
};

export type ContextPortfolioBacklogBucket = {
  overdue: number;
  due_soon: number;
};

export type ContextPortfolioReport = {
  today: string;
  summary: {
    total_units: number;
    feedback_events: number;
    active_goal_count: number;
    overdue_reviews: number;
    due_soon_reviews: number;
  };
  top_value_units: ContextValueUnitScore[];
  low_value_high_maintenance: ContextValueUnitScore[];
  duplicate_clusters: ContextPortfolioDuplicateCluster[];
  review_backlog: {
    by_type: Record<string, ContextPortfolioBacklogBucket>;
    by_scope_level: Record<string, ContextPortfolioBacklogBucket>;
  };
};

export type ComputeContextValueScoresOptions = {
  units: ParsedContextUnit[];
  feedbackEvents: RetrievalFeedbackEvent[];
  activeGoals: Array<{ id: string; related_context: string[] }>;
  today: string;
};

export type BuildContextPortfolioReportOptions = ComputeContextValueScoresOptions & {
  topN?: number;
};

function round(value: number): number {
  return Number(value.toFixed(6));
}

function hashSha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function updateBacklogBucket(
  table: Record<string, ContextPortfolioBacklogBucket>,
  key: string,
  bucket: 'overdue' | 'due_soon'
): void {
  const existing = table[key] ?? { overdue: 0, due_soon: 0 };
  existing[bucket] += 1;
  table[key] = existing;
}

function collectFeedbackStats(events: RetrievalFeedbackEvent[]): {
  acceptedById: Map<string, number>;
  rejectedById: Map<string, number>;
  seenById: Map<string, number>;
} {
  const acceptedById = new Map<string, number>();
  const rejectedById = new Map<string, number>();
  const seenById = new Map<string, number>();

  for (const event of events) {
    for (const id of event.accepted_ids) {
      acceptedById.set(id, (acceptedById.get(id) ?? 0) + 1);
      seenById.set(id, (seenById.get(id) ?? 0) + 1);
    }
    for (const id of event.rejected_ids) {
      rejectedById.set(id, (rejectedById.get(id) ?? 0) + 1);
      seenById.set(id, (seenById.get(id) ?? 0) + 1);
    }
  }

  return { acceptedById, rejectedById, seenById };
}

export function computeContextValueScores(
  options: ComputeContextValueScoresOptions
): ContextValueScoreReport {
  const review = computeContextReview(options.units, {
    today: options.today,
    includeDeprecated: true
  });
  const reviewById = new Map(review.entries.map((entry) => [entry.id, entry]));
  const feedbackStats = collectFeedbackStats(options.feedbackEvents);
  const feedbackEventCount = options.feedbackEvents.length;
  const activeGoalLinkCountById = new Map<string, number>();

  for (const goal of options.activeGoals) {
    const uniqueIds = [...new Set(goal.related_context)];
    for (const contextId of uniqueIds) {
      activeGoalLinkCountById.set(contextId, (activeGoalLinkCountById.get(contextId) ?? 0) + 1);
    }
  }

  const scoredUnits = options.units
    .map((unit): ContextValueUnitScore => {
      const acceptedCount = feedbackStats.acceptedById.get(unit.id) ?? 0;
      const rejectedCount = feedbackStats.rejectedById.get(unit.id) ?? 0;
      const seenCount = feedbackStats.seenById.get(unit.id) ?? 0;
      const activeGoalLinks = activeGoalLinkCountById.get(unit.id) ?? 0;
      const reviewEntry = reviewById.get(unit.id);
      const daysOverdue = reviewEntry?.days_overdue ?? 0;

      const acceptanceFrequency = feedbackEventCount > 0 ? acceptedCount / feedbackEventCount : 0;
      const acceptanceComponent = acceptanceFrequency * 100;
      const goalComponent = activeGoalLinks * 15;
      const overduePenalty = Math.min(daysOverdue, 365) * 0.5;
      const rejectionPenalty = rejectedCount * 2;
      const valueScore = round(
        acceptanceComponent + goalComponent - overduePenalty - rejectionPenalty
      );

      return {
        id: unit.id,
        type: unit.type,
        scope_level: unit.scope.level,
        validity_state: unit.validity.state,
        statement: unit.statement,
        value_score: valueScore,
        breakdown: {
          accepted_feedback_count: acceptedCount,
          rejected_feedback_count: rejectedCount,
          feedback_events_with_unit: seenCount,
          acceptance_frequency: round(acceptanceFrequency),
          active_goal_links: activeGoalLinks,
          days_overdue: daysOverdue,
          acceptance_component: round(acceptanceComponent),
          goal_component: goalComponent,
          overdue_penalty: round(overduePenalty),
          rejection_penalty: rejectionPenalty
        }
      };
    })
    .sort((left, right) => right.value_score - left.value_score || left.id.localeCompare(right.id));

  return {
    today: options.today,
    total_units: options.units.length,
    feedback_events: feedbackEventCount,
    active_goal_count: options.activeGoals.length,
    scored_units: scoredUnits
  };
}

function computeDuplicateClusters(units: ParsedContextUnit[]): ContextPortfolioDuplicateCluster[] {
  if (units.length <= 1) return [];
  const haystacks = precomputeRetrievalHaystacks(units);
  const groups = new Map<string, string[]>();

  for (const unit of units) {
    const haystack = haystacks.get(unit.id) ?? '';
    const canonical = canonicalizeRetrievalText(haystack);
    const hash = hashSha256(canonical);
    const ids = groups.get(hash) ?? [];
    ids.push(unit.id);
    groups.set(hash, ids);
  }

  return [...groups.entries()]
    .filter(([, ids]) => ids.length > 1)
    .map(([hash, ids]) => ({
      hash,
      ids: ids.slice().sort((left, right) => left.localeCompare(right))
    }))
    .sort(
      (left, right) =>
        right.ids.length - left.ids.length || left.ids[0]!.localeCompare(right.ids[0]!)
    );
}

export function buildContextPortfolioReport(
  options: BuildContextPortfolioReportOptions
): ContextPortfolioReport {
  const topN = options.topN ?? 10;
  if (!Number.isFinite(topN) || topN <= 0) {
    throw new Error(`Invalid topN ${String(topN)}; expected a positive integer`);
  }

  const scoreReport = computeContextValueScores(options);
  const review = computeContextReview(options.units, {
    today: options.today,
    includeDeprecated: true
  });
  const reviewById = new Map(review.entries.map((entry) => [entry.id, entry]));

  const topValueUnits = scoreReport.scored_units.slice(0, topN);
  const lowValueHighMaintenance = scoreReport.scored_units
    .filter((entry) => {
      const daysOverdue = reviewById.get(entry.id)?.days_overdue ?? 0;
      return (
        daysOverdue > 0 && (entry.value_score <= 0 || entry.breakdown.accepted_feedback_count === 0)
      );
    })
    .sort((left, right) => {
      const leftOverdue = reviewById.get(left.id)?.days_overdue ?? 0;
      const rightOverdue = reviewById.get(right.id)?.days_overdue ?? 0;
      return (
        rightOverdue - leftOverdue ||
        left.value_score - right.value_score ||
        left.id.localeCompare(right.id)
      );
    })
    .slice(0, topN);

  const byType: Record<string, ContextPortfolioBacklogBucket> = {};
  const byScopeLevel: Record<string, ContextPortfolioBacklogBucket> = {};
  for (const entry of review.entries) {
    if (entry.bucket !== 'overdue' && entry.bucket !== 'due_soon') continue;
    updateBacklogBucket(byType, entry.type, entry.bucket);
    updateBacklogBucket(byScopeLevel, entry.scope_level, entry.bucket);
  }

  return {
    today: options.today,
    summary: {
      total_units: options.units.length,
      feedback_events: options.feedbackEvents.length,
      active_goal_count: options.activeGoals.length,
      overdue_reviews: review.summary.overdue,
      due_soon_reviews: review.summary.due_soon
    },
    top_value_units: topValueUnits,
    low_value_high_maintenance: lowValueHighMaintenance,
    duplicate_clusters: computeDuplicateClusters(options.units),
    review_backlog: {
      by_type: byType,
      by_scope_level: byScopeLevel
    }
  };
}
