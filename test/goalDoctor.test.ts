/**
 * Tests for Goal Doctor (goal↔context drift signals).
 */
import { describe, expect, it } from 'vitest';
import type { ParsedContextUnit } from '../src/context-engine/io.js';
import type { GoalEntry } from '../src/goal-tracker/goalSchema.js';
import { runGoalDoctor } from '../src/goal-tracker/goalDoctor.js';

function sampleContextUnit(overrides: Partial<ParsedContextUnit>): ParsedContextUnit {
  return {
    id: 'CTX-001',
    type: 'principle',
    scope: {
      level: 'system',
      components: ['repo'],
      applies_to: ['all'],
      temporal: 'always'
    },
    statement: 'Sample statement.',
    rationale: 'Sample rationale.',
    source: { origin: 'repository', references: ['README.md'] },
    evidence: { kind: 'paraphrase', details: 'Sample evidence.' },
    validity: { state: 'confirmed', reviewed: '2026-01-01', review_interval_days: 10 },
    confidence: 'high',
    tags: [],
    related: [],
    last_reviewed: '2026-01-01',
    __meta: { file: 'Context/units/CTX-001.md', docIndex: 0 },
    ...overrides
  };
}

function sampleGoal(overrides: Partial<GoalEntry>): GoalEntry {
  return {
    id: 'GOAL-001',
    statement: 'Sample goal.',
    level: 'secondary',
    parent_goal: 'GOAL-000',
    status: 'active',
    priority: 5,
    success_criteria: [],
    failure_modes: [],
    non_goals: [],
    related_context: [],
    metadata: {
      created: '2026-02-01',
      updated: '2026-02-01',
      owner: 'test',
      tags: []
    },
    ...overrides
  };
}

describe('runGoalDoctor', () => {
  it('reports missing links, broken links, and overdue linked context', () => {
    const contextUnits: ParsedContextUnit[] = [
      sampleContextUnit({
        id: 'CTX-001',
        type: 'principle',
        validity: { state: 'confirmed', reviewed: '2026-01-01', review_interval_days: 10 },
        last_reviewed: '2026-01-01'
      }),
      sampleContextUnit({
        id: 'CTX-002',
        type: 'decision',
        validity: { state: 'confirmed', reviewed: '2026-01-25', review_interval_days: 30 },
        last_reviewed: '2026-01-25'
      })
    ];

    const goals: GoalEntry[] = [
      sampleGoal({ id: 'GOAL-001', related_context: [] }),
      sampleGoal({ id: 'GOAL-002', related_context: ['CTX-999'] }),
      sampleGoal({ id: 'GOAL-003', related_context: ['CTX-001', 'CTX-002'] })
    ];

    const report = runGoalDoctor({
      goals,
      context_units: contextUnits,
      today: '2026-02-01'
    });

    expect(report.summary.active_goals_total).toBe(3);
    expect(report.summary.active_missing_related_context).toBe(1);
    expect(report.summary.active_broken_related_context_links).toBe(1);
    expect(report.summary.active_linked_context_overdue).toBe(1);

    const byGoal = new Map(report.goals.map((entry) => [entry.goal_id, entry]));
    expect(byGoal.get('GOAL-002')?.broken_related_context).toEqual(['CTX-999']);
    expect(byGoal.get('GOAL-003')?.context_type_coverage).toEqual({ decision: 1, principle: 1 });
    expect(byGoal.get('GOAL-003')?.overdue_related_context[0]?.id).toBe('CTX-001');

    expect(report.findings.map((f) => f.category).sort()).toEqual(
      [
        'broken_related_context_link',
        'linked_context_overdue_review',
        'missing_related_context'
      ].sort()
    );
  });

  it('treats deprecated context as missing by default', () => {
    const goals: GoalEntry[] = [sampleGoal({ id: 'GOAL-010', related_context: ['CTX-003'] })];
    const contextUnits: ParsedContextUnit[] = [
      sampleContextUnit({
        id: 'CTX-003',
        validity: { state: 'deprecated', reviewed: '2026-01-01', review_interval_days: 365 },
        last_reviewed: '2026-01-01'
      })
    ];

    const report = runGoalDoctor({ goals, context_units: contextUnits, today: '2026-02-01' });
    expect(report.summary.active_broken_related_context_links).toBe(1);

    const reportIncludingDeprecated = runGoalDoctor({
      goals,
      context_units: contextUnits,
      today: '2026-02-01',
      includeDeprecatedContext: true
    });
    expect(reportIncludingDeprecated.summary.active_broken_related_context_links).toBe(0);
  });
});
