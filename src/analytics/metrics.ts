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
import type { AgentRunSummary } from '../agent/runSchema.js';
import type { ContextUnit } from '../context-engine/contextUnitSchema.js';
import type { DecisionEntry } from '../decision-recorder/decisionSchema.js';
import type { GoalEntry } from '../goal-tracker/goalSchema.js';
import type { InvariantEntry } from '../invariant-guardian/invariantSchema.js';
import type { IterationRecord } from '../iteration-memory/iterationSchema.js';
import type { RetrievalFeedbackEvent } from '../runtime/feedbackStore.js';
import type { ProductivityEvent, TaskSession } from '../runtime/taskSession.js';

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
    broken_related_context_links: number;
    linked_overdue_context: number;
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
  task_sessions: {
    total: number;
    by_status: Record<string, number>;
    in_progress: number;
    completed: number;
    abandoned: number;
    completion_rate: number;
    last_completed: string | null;
  };
  protocol_compliance: {
    sessions_with_plan_summary: number;
    sessions_with_protocol_events: number;
    sessions_full_protocol: number;
    full_protocol_rate: number;
    event_occurrences: Record<string, number>;
    event_session_coverage: Record<string, number>;
  };
  productivity: {
    events: number;
    by_type: Record<string, number>;
    last_event_at: string | null;
  };
  retrieval: {
    feedback_events: number;
    acceptance_rate: number;
    by_profile: Record<string, number>;
    by_strategy: Record<string, number>;
  };
  agent_cost?: {
    total_runs: number;
    completed_runs: number;
    failed_runs: number;
    total_input_tokens: number;
    total_output_tokens: number;
    total_tokens: number;
    estimated_cost_usd: number;
    actual_cost_usd: number;
    cache_reuse_rate: number;
    value_scoreboard: {
      tokens_saved: number;
      cost_avoided_usd: number;
      cache_reuse_rate: number;
      retrieval_acceptance_rate: number;
      failure_rate: number;
    };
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
  task_sessions?: TaskSession[];
  productivity_events?: ProductivityEvent[];
  agent_runs?: AgentRunSummary[];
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
  let activeBrokenRelatedContextLinks = 0;
  let activeLinkedOverdueContext = 0;
  const contextById = new Map(contextUnits.map((unit) => [unit.id, unit]));
  const overdueContextIds = new Set(overdueUnits.map((unit) => unit.id));
  for (const goal of options.goals) {
    increment(goalByStatus, goal.status);
    if (goal.status === 'active') {
      activeGoals += 1;
      if (goal.related_context.length === 0) activeMissingContext += 1;
      for (const ctxId of goal.related_context) {
        if (!contextById.has(ctxId)) {
          activeBrokenRelatedContextLinks += 1;
          continue;
        }
        if (overdueContextIds.has(ctxId)) {
          activeLinkedOverdueContext += 1;
        }
      }
    }
  }
  if (activeMissingContext > 0) {
    warnings.push(`Active goals missing related_context: ${activeMissingContext}`);
  }
  if (activeBrokenRelatedContextLinks > 0) {
    warnings.push(
      `Active goals have broken related_context links: ${activeBrokenRelatedContextLinks}`
    );
  }
  if (activeLinkedOverdueContext > 0) {
    warnings.push(`Active goals link overdue context: ${activeLinkedOverdueContext}`);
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
  if (options.iterations.length === 0) {
    warnings.push('No iteration records found');
  }

  const taskSessions = options.task_sessions ?? [];
  const taskSessionsByStatus: Record<string, number> = {};
  let taskSessionsInProgress = 0;
  let taskSessionsCompleted = 0;
  let taskSessionsAbandoned = 0;
  let taskSessionsWithPlanSummary = 0;
  let taskSessionsWithProtocolEvents = 0;
  let taskSessionsFullProtocol = 0;
  const protocolEventOccurrences: Record<string, number> = {};
  const protocolEventSessionCoverageCount: Record<string, number> = {};
  const requiredProtocolEvents = new Set<string>([
    'invariants_checked',
    'changes_executed',
    'tests_run',
    'session_closed'
  ]);
  let lastTaskCompletedDay: number | null = null;
  for (const session of taskSessions) {
    increment(taskSessionsByStatus, session.status);
    if (session.status === 'in_progress') taskSessionsInProgress += 1;
    if (session.status === 'completed') {
      taskSessionsCompleted += 1;
      if (session.completed_on) {
        const d = parseYyyyMmDdToUtcDay(session.completed_on);
        if (lastTaskCompletedDay === null || d > lastTaskCompletedDay) lastTaskCompletedDay = d;
      }
    }
    if (session.status === 'abandoned') taskSessionsAbandoned += 1;
    if (session.plan_summary) taskSessionsWithPlanSummary += 1;

    const protocolEvents = session.protocol_events ?? [];
    if (protocolEvents.length > 0) taskSessionsWithProtocolEvents += 1;
    const uniqueTypes = new Set<string>();
    for (const event of protocolEvents) {
      increment(protocolEventOccurrences, event.type);
      uniqueTypes.add(event.type);
    }
    for (const type of uniqueTypes) {
      increment(protocolEventSessionCoverageCount, type);
    }
    const hasAllRequired = [...requiredProtocolEvents].every((type) => uniqueTypes.has(type));
    if (hasAllRequired) taskSessionsFullProtocol += 1;
  }
  const taskSessionCompletionRate =
    taskSessions.length === 0 ? 0 : taskSessionsCompleted / taskSessions.length;
  const fullProtocolRate =
    taskSessions.length === 0 ? 0 : taskSessionsFullProtocol / taskSessions.length;
  const protocolEventSessionCoverage: Record<string, number> = {};
  for (const [eventType, count] of Object.entries(protocolEventSessionCoverageCount)) {
    protocolEventSessionCoverage[eventType] =
      taskSessions.length === 0 ? 0 : count / taskSessions.length;
  }
  let lastTaskCompleted: string | null = null;
  if (lastTaskCompletedDay !== null) {
    const utcMs = lastTaskCompletedDay * 86_400_000;
    lastTaskCompleted = new Date(utcMs).toISOString().slice(0, 10);
  }
  if (taskSessions.length === 0) {
    warnings.push('No task sessions recorded');
  }

  const productivityEvents = options.productivity_events ?? [];
  const productivityByType: Record<string, number> = {};
  let lastProductivityEventAt: string | null = null;
  for (const event of productivityEvents) {
    increment(productivityByType, event.type);
    if (!lastProductivityEventAt || event.recorded_at > lastProductivityEventAt) {
      lastProductivityEventAt = event.recorded_at;
    }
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
  if (feedbackEvents.length === 0) {
    warnings.push('No retrieval feedback events recorded');
  }

  const agentRuns = options.agent_runs ?? [];
  const completedAgentRuns = agentRuns.filter((run) => run.status === 'completed');
  const failedAgentRuns = agentRuns.filter(
    (run) => run.status === 'failed' || run.status === 'canceled'
  );
  const totalInputTokens = agentRuns.reduce(
    (sum, run) => sum + (run.token_usage?.actual_input_tokens ?? run.llm?.input_tokens ?? 0),
    0
  );
  const totalOutputTokens = agentRuns.reduce(
    (sum, run) => sum + (run.token_usage?.actual_output_tokens ?? run.llm?.output_tokens ?? 0),
    0
  );
  const estimatedCostUsd = agentRuns.reduce(
    (sum, run) => sum + (run.cost_estimate?.total_usd ?? 0),
    0
  );
  const actualCostUsd = agentRuns.reduce((sum, run) => sum + (run.cost_actual?.total_usd ?? 0), 0);
  const cacheReuseRatios = agentRuns
    .map((run) => run.cache_effectiveness?.reuse_ratio)
    .filter((ratio): ratio is number => typeof ratio === 'number');
  const cacheReuseRate =
    cacheReuseRatios.length === 0
      ? 0
      : cacheReuseRatios.reduce((sum, ratio) => sum + ratio, 0) / cacheReuseRatios.length;
  const tokensSaved = agentRuns.reduce(
    (sum, run) => sum + (run.optimization?.savings_tokens ?? 0),
    0
  );
  const costAvoidedUsd = agentRuns.reduce(
    (sum, run) => sum + (run.optimization?.savings_usd ?? 0),
    0
  );
  const failureRate = agentRuns.length === 0 ? 0 : failedAgentRuns.length / agentRuns.length;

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
      active_missing_related_context: activeMissingContext,
      broken_related_context_links: activeBrokenRelatedContextLinks,
      linked_overdue_context: activeLinkedOverdueContext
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
    task_sessions: {
      total: taskSessions.length,
      by_status: taskSessionsByStatus,
      in_progress: taskSessionsInProgress,
      completed: taskSessionsCompleted,
      abandoned: taskSessionsAbandoned,
      completion_rate: taskSessionCompletionRate,
      last_completed: lastTaskCompleted
    },
    protocol_compliance: {
      sessions_with_plan_summary: taskSessionsWithPlanSummary,
      sessions_with_protocol_events: taskSessionsWithProtocolEvents,
      sessions_full_protocol: taskSessionsFullProtocol,
      full_protocol_rate: fullProtocolRate,
      event_occurrences: protocolEventOccurrences,
      event_session_coverage: protocolEventSessionCoverage
    },
    productivity: {
      events: productivityEvents.length,
      by_type: productivityByType,
      last_event_at: lastProductivityEventAt
    },
    retrieval: {
      feedback_events: feedbackEvents.length,
      acceptance_rate: acceptanceRate,
      by_profile: byProfile,
      by_strategy: byStrategy
    },
    ...(options.agent_runs
      ? {
          agent_cost: {
            total_runs: agentRuns.length,
            completed_runs: completedAgentRuns.length,
            failed_runs: failedAgentRuns.length,
            total_input_tokens: totalInputTokens,
            total_output_tokens: totalOutputTokens,
            total_tokens: totalInputTokens + totalOutputTokens,
            estimated_cost_usd: Math.round(estimatedCostUsd * 100_000) / 100_000,
            actual_cost_usd: Math.round(actualCostUsd * 100_000) / 100_000,
            cache_reuse_rate: Number(cacheReuseRate.toFixed(4)),
            value_scoreboard: {
              tokens_saved: tokensSaved,
              cost_avoided_usd: Math.round(costAvoidedUsd * 100_000) / 100_000,
              cache_reuse_rate: Number(cacheReuseRate.toFixed(4)),
              retrieval_acceptance_rate: acceptanceRate,
              failure_rate: Number(failureRate.toFixed(4))
            }
          }
        }
      : {})
  };
}
