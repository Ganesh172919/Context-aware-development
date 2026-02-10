/**
 * Repository metrics and health signals.
 *
 * Metrics are derived from the current contents of all stores and are intended
 * to answer questions like:
 * - “How much context do we have, and is it maintained?”
 * - “Are there active goals missing related context?”
 * - “Do registries show drift or unhealthy distributions?”
 *
 * The most important “actionable” signal today is review staleness:
 * - context units carry review metadata (`validity.reviewed`, `review_interval_days`)
 * - metrics compute which units are overdue
 *
 * References:
 * - CLI surface: `cad metrics --json` (see `src/cli/metricsCommands.ts`)
 * - Experiment logs: `docs/experiment-logs/`
 */
import type { ComponentEntry } from '../component-registry/componentSchema.js';
import type { ContextUnit } from '../context-engine/contextUnitSchema.js';
import type { DecisionEntry } from '../decision-recorder/decisionSchema.js';
import type { GoalEntry } from '../goal-tracker/goalSchema.js';
import type { InvariantEntry } from '../invariant-guardian/invariantSchema.js';
import type { IterationRecord } from '../iteration-memory/iterationSchema.js';
import type { RetrievalFeedbackEvent } from '../runtime/feedbackStore.js';

export type MetricsSummary = {
  today: string;
  warnings: string[];
  context: {
    total: number;
    by_type: Record<string, number>;
    by_scope_level: Record<string, number>;
    by_validity: Record<string, number>;
    overdue_reviews: {
      count: number;
      units: Array<{
        id: string;
        days_overdue: number;
        reviewed: string;
        review_interval_days: number;
        validity_state: string;
        statement: string;
      }>;
    };
  };
  goals: {
    total: number;
    by_status: Record<string, number>;
    active: number;
    active_missing_related_context: number;
  };
  decisions: {
    total: number;
    by_status: Record<string, number>;
    by_type: Record<string, number>;
  };
  invariants: {
    total: number;
    by_category: Record<string, number>;
    by_severity: Record<string, number>;
  };
  components: {
    total: number;
    by_status: Record<string, number>;
    by_stability: Record<string, number>;
  };
  iterations: {
    total: number;
    by_status: Record<string, number>;
    in_progress: number;
    last_completed: string | null;
  };
  retrieval: {
    feedback_events: number;
    acceptance_rate: number;
    by_profile: Record<string, number>;
    by_strategy: Record<string, number>;
  };
};

function parseYyyyMmDdToUtcDay(dateString: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateString);
  if (!match) throw new Error(`Invalid date: ${dateString}`);
  const year = Number.parseInt(match[1] ?? '', 10);
  const month = Number.parseInt(match[2] ?? '', 10);
  const day = Number.parseInt(match[3] ?? '', 10);
  const utcMs = Date.UTC(year, month - 1, day);
  return Math.floor(utcMs / 86_400_000);
}

function todayYyyyMmDd(): string {
  return new Date().toISOString().slice(0, 10);
}

function addDays(utcDay: number, days: number): number {
  return utcDay + days;
}

function increment(map: Record<string, number>, key: string): void {
  map[key] = (map[key] ?? 0) + 1;
}

export function computeMetricsSummary(options: {
  today?: string;
  context_units: ContextUnit[];
  goals: GoalEntry[];
  decisions: DecisionEntry[];
  invariants: InvariantEntry[];
  components: ComponentEntry[];
  iterations: IterationRecord[];
  retrieval_feedback_events?: RetrievalFeedbackEvent[];
  include_deprecated_context?: boolean;
}): MetricsSummary {
  const today = options.today ?? todayYyyyMmDd();
  const todayDay = parseYyyyMmDdToUtcDay(today);

  const warnings: string[] = [];

  const contextUnits = options.include_deprecated_context
    ? options.context_units
    : options.context_units.filter((u) => u.validity.state !== 'deprecated');

  const contextByType: Record<string, number> = {};
  const contextByLevel: Record<string, number> = {};
  const contextByValidity: Record<string, number> = {};

  const overdueUnits: MetricsSummary['context']['overdue_reviews']['units'] = [];

  for (const unit of contextUnits) {
    increment(contextByType, unit.type);
    increment(contextByLevel, unit.scope.level);
    increment(contextByValidity, unit.validity.state);

    const reviewedDay = parseYyyyMmDdToUtcDay(unit.validity.reviewed);
    const dueDay = addDays(reviewedDay, unit.validity.review_interval_days);
    const daysOverdue = todayDay - dueDay;
    if (daysOverdue > 0) {
      overdueUnits.push({
        id: unit.id,
        days_overdue: daysOverdue,
        reviewed: unit.validity.reviewed,
        review_interval_days: unit.validity.review_interval_days,
        validity_state: unit.validity.state,
        statement: unit.statement
      });
    }
  }

  overdueUnits.sort((a, b) => b.days_overdue - a.days_overdue || a.id.localeCompare(b.id));
  if (overdueUnits.length > 0) {
    warnings.push(`Context review overdue: ${overdueUnits.length}`);
  }

  const goalByStatus: Record<string, number> = {};
  let activeGoals = 0;
  let activeMissingContext = 0;
  for (const goal of options.goals) {
    increment(goalByStatus, goal.status);
    if (goal.status === 'active') {
      activeGoals += 1;
      if (goal.related_context.length === 0) activeMissingContext += 1;
    }
  }
  if (activeMissingContext > 0) {
    warnings.push(`Active goals missing related_context: ${activeMissingContext}`);
  }

  const decisionByStatus: Record<string, number> = {};
  const decisionByType: Record<string, number> = {};
  for (const decision of options.decisions) {
    increment(decisionByStatus, decision.status);
    increment(decisionByType, decision.type);
  }

  const invariantByCategory: Record<string, number> = {};
  const invariantBySeverity: Record<string, number> = {};
  for (const inv of options.invariants) {
    increment(invariantByCategory, inv.category);
    increment(invariantBySeverity, inv.violation.severity);
  }

  const componentByStatus: Record<string, number> = {};
  const componentByStability: Record<string, number> = {};
  for (const comp of options.components) {
    increment(componentByStatus, comp.status);
    increment(componentByStability, comp.stability);
  }

  const iterationByStatus: Record<string, number> = {};
  let inProgress = 0;
  let lastCompletedDay: number | null = null;
  for (const iter of options.iterations) {
    increment(iterationByStatus, iter.status);
    if (iter.status === 'in_progress') inProgress += 1;
    if (iter.status === 'completed' && iter.timestamps.completed) {
      const d = parseYyyyMmDdToUtcDay(iter.timestamps.completed);
      if (lastCompletedDay === null || d > lastCompletedDay) lastCompletedDay = d;
    }
  }

  let lastCompleted: string | null = null;
  if (lastCompletedDay !== null) {
    const utcMs = lastCompletedDay * 86_400_000;
    lastCompleted = new Date(utcMs).toISOString().slice(0, 10);
  }

  const feedbackEvents = options.retrieval_feedback_events ?? [];
  let acceptedTotal = 0;
  let rejectedTotal = 0;
  const byProfile: Record<string, number> = {};
  const byStrategy: Record<string, number> = {};
  for (const event of feedbackEvents) {
    acceptedTotal += event.accepted_ids.length;
    rejectedTotal += event.rejected_ids.length;
    const profile = event.profile?.trim() || 'unprofiled';
    increment(byProfile, profile);
    increment(byStrategy, event.strategy ?? 'legacy');
  }
  const feedbackDenominator = acceptedTotal + rejectedTotal;
  const acceptanceRate = feedbackDenominator === 0 ? 0 : acceptedTotal / feedbackDenominator;

  return {
    today,
    warnings,
    context: {
      total: contextUnits.length,
      by_type: contextByType,
      by_scope_level: contextByLevel,
      by_validity: contextByValidity,
      overdue_reviews: { count: overdueUnits.length, units: overdueUnits }
    },
    goals: {
      total: options.goals.length,
      by_status: goalByStatus,
      active: activeGoals,
      active_missing_related_context: activeMissingContext
    },
    decisions: {
      total: options.decisions.length,
      by_status: decisionByStatus,
      by_type: decisionByType
    },
    invariants: {
      total: options.invariants.length,
      by_category: invariantByCategory,
      by_severity: invariantBySeverity
    },
    components: {
      total: options.components.length,
      by_status: componentByStatus,
      by_stability: componentByStability
    },
    iterations: {
      total: options.iterations.length,
      by_status: iterationByStatus,
      in_progress: inProgress,
      last_completed: lastCompleted
    },
    retrieval: {
      feedback_events: feedbackEvents.length,
      acceptance_rate: acceptanceRate,
      by_profile: byProfile,
      by_strategy: byStrategy
    }
  };
}
