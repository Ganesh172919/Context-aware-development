/**
 * Goal↔Context drift diagnostics.
 *
 * `runGoalDoctor()` checks that active goals are linked to real, maintained
 * context units and surfaces actionable findings (missing links, broken links,
 * and overdue reviews).
 */
import type { GoalEntry } from './goalSchema.js';

export type GoalDoctorSeverity = 'low' | 'medium' | 'high';

export type GoalDoctorCategory =
  | 'missing_related_context'
  | 'broken_related_context_link'
  | 'linked_context_overdue_review';

export type GoalDoctorFinding = {
  id: string;
  severity: GoalDoctorSeverity;
  category: GoalDoctorCategory;
  goal_id: string;
  context_id?: string;
  message: string;
  suggestion: string;
};

export type GoalDoctorOverdueContext = {
  id: string;
  reviewed: string;
  review_interval_days: number;
  due_on: string;
  days_overdue: number;
};

export type GoalDoctorGoalReport = {
  goal_id: string;
  goal_status: string;
  goal_level: string;
  goal_priority: number;
  statement: string;
  related_context: string[];
  context_type_coverage: Record<string, number>;
  broken_related_context: string[];
  overdue_related_context: GoalDoctorOverdueContext[];
  finding_count: number;
};

export type GoalDoctorReport = {
  generated_at: string;
  summary: {
    active_goals_total: number;
    active_missing_related_context: number;
    active_broken_related_context_links: number;
    active_linked_context_overdue: number;
  };
  goals: GoalDoctorGoalReport[];
  findings: GoalDoctorFinding[];
};

export type GoalDoctorContextUnit = {
  id: string;
  type: string;
  validity: {
    state: string;
    reviewed: string;
    review_interval_days: number;
  };
};

export type RunGoalDoctorOptions = {
  goals: GoalEntry[];
  context_units: GoalDoctorContextUnit[];
  includeDeprecatedContext?: boolean;
  today?: string;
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

function formatUtcDayAsYyyyMmDd(utcDay: number): string {
  const utcMs = utcDay * 86_400_000;
  return new Date(utcMs).toISOString().slice(0, 10);
}

function todayYyyyMmDd(): string {
  return new Date().toISOString().slice(0, 10);
}

function addDays(utcDay: number, days: number): number {
  return utcDay + days;
}

function severityRank(value: GoalDoctorSeverity): number {
  if (value === 'high') return 0;
  if (value === 'medium') return 1;
  return 2;
}

function findingId(goalId: string, category: GoalDoctorCategory, contextId?: string): string {
  return `FND-${goalId}-${category}${contextId ? `-${contextId}` : ''}`;
}

const CATEGORY_REMEDIATION: Record<
  GoalDoctorCategory,
  { severity: GoalDoctorSeverity; suggestion: string }
> = {
  missing_related_context: {
    severity: 'medium',
    suggestion:
      'Add CTX references to goal.related_context so retrieval can anchor packages on intent links.'
  },
  broken_related_context_link: {
    severity: 'high',
    suggestion:
      'Fix goal.related_context to reference existing CTX ids (or add the missing context unit).'
  },
  linked_context_overdue_review: {
    severity: 'medium',
    suggestion:
      'Review and update linked context (validity.reviewed, evidence, and related links) to keep goals aligned.'
  }
};

export function runGoalDoctor(options: RunGoalDoctorOptions): GoalDoctorReport {
  const includeDeprecatedContext = options.includeDeprecatedContext ?? false;
  const today = options.today ?? todayYyyyMmDd();
  const todayDay = parseYyyyMmDdToUtcDay(today);

  const eligibleContextUnits = includeDeprecatedContext
    ? options.context_units
    : options.context_units.filter((unit) => unit.validity.state !== 'deprecated');
  const contextById = new Map<string, GoalDoctorContextUnit>();
  for (const unit of eligibleContextUnits) contextById.set(unit.id, unit);

  const activeGoals = options.goals.filter((goal) => goal.status === 'active');

  const findings: GoalDoctorFinding[] = [];
  const goals: GoalDoctorGoalReport[] = [];

  let activeMissingRelatedContext = 0;
  let activeBrokenRelatedContextLinks = 0;
  let activeLinkedContextOverdue = 0;

  for (const goal of activeGoals) {
    const coverage: Record<string, number> = {};
    const broken: string[] = [];
    const overdue: GoalDoctorOverdueContext[] = [];
    let goalFindingCount = 0;

    if (goal.related_context.length === 0) {
      activeMissingRelatedContext += 1;
      const remediation = CATEGORY_REMEDIATION.missing_related_context;
      findings.push({
        id: findingId(goal.id, 'missing_related_context'),
        severity: remediation.severity,
        category: 'missing_related_context',
        goal_id: goal.id,
        message: 'Active goal has no related_context links.',
        suggestion: remediation.suggestion
      });
      goalFindingCount += 1;
    }

    for (const ctxId of goal.related_context) {
      const unit = contextById.get(ctxId);
      if (!unit) {
        activeBrokenRelatedContextLinks += 1;
        broken.push(ctxId);
        const remediation = CATEGORY_REMEDIATION.broken_related_context_link;
        findings.push({
          id: findingId(goal.id, 'broken_related_context_link', ctxId),
          severity: remediation.severity,
          category: 'broken_related_context_link',
          goal_id: goal.id,
          context_id: ctxId,
          message: `Goal references missing context id ${ctxId}.`,
          suggestion: remediation.suggestion
        });
        goalFindingCount += 1;
        continue;
      }

      coverage[unit.type] = (coverage[unit.type] ?? 0) + 1;
      const reviewedDay = parseYyyyMmDdToUtcDay(unit.validity.reviewed);
      const dueDay = addDays(reviewedDay, unit.validity.review_interval_days);
      const daysOverdue = todayDay - dueDay;
      if (daysOverdue > 0) {
        activeLinkedContextOverdue += 1;
        overdue.push({
          id: unit.id,
          reviewed: unit.validity.reviewed,
          review_interval_days: unit.validity.review_interval_days,
          due_on: formatUtcDayAsYyyyMmDd(dueDay),
          days_overdue: daysOverdue
        });
        const remediation = CATEGORY_REMEDIATION.linked_context_overdue_review;
        findings.push({
          id: findingId(goal.id, 'linked_context_overdue_review', unit.id),
          severity: remediation.severity,
          category: 'linked_context_overdue_review',
          goal_id: goal.id,
          context_id: unit.id,
          message: `Goal links to context ${unit.id} that is ${daysOverdue}d overdue for review (due ${formatUtcDayAsYyyyMmDd(dueDay)}).`,
          suggestion: remediation.suggestion
        });
        goalFindingCount += 1;
      }
    }

    broken.sort((a, b) => a.localeCompare(b));
    overdue.sort((a, b) => b.days_overdue - a.days_overdue || a.id.localeCompare(b.id));

    goals.push({
      goal_id: goal.id,
      goal_status: goal.status,
      goal_level: goal.level,
      goal_priority: goal.priority,
      statement: goal.statement,
      related_context: [...goal.related_context].sort((a, b) => a.localeCompare(b)),
      context_type_coverage: Object.fromEntries(
        Object.entries(coverage).sort((a, b) => a[0].localeCompare(b[0]))
      ),
      broken_related_context: broken,
      overdue_related_context: overdue,
      finding_count: goalFindingCount
    });
  }

  findings.sort(
    (a, b) =>
      severityRank(a.severity) - severityRank(b.severity) ||
      a.goal_id.localeCompare(b.goal_id) ||
      (a.context_id ?? '').localeCompare(b.context_id ?? '') ||
      a.category.localeCompare(b.category)
  );
  goals.sort((a, b) => a.goal_id.localeCompare(b.goal_id));

  return {
    generated_at: new Date().toISOString(),
    summary: {
      active_goals_total: activeGoals.length,
      active_missing_related_context: activeMissingRelatedContext,
      active_broken_related_context_links: activeBrokenRelatedContextLinks,
      active_linked_context_overdue: activeLinkedContextOverdue
    },
    goals,
    findings
  };
}
