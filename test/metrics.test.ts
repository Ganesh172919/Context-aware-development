import { describe, expect, it } from 'vitest';
import type { ComponentEntry } from '../src/component-registry/componentSchema.js';
import type { ContextUnit } from '../src/context-engine/contextUnitSchema.js';
import type { DecisionEntry } from '../src/decision-recorder/decisionSchema.js';
import type { GoalEntry } from '../src/goal-tracker/goalSchema.js';
import type { InvariantEntry } from '../src/invariant-guardian/invariantSchema.js';
import type { IterationRecord } from '../src/iteration-memory/iterationSchema.js';
import { computeMetricsSummary } from '../src/analytics/metrics.js';

function unit(overrides?: Partial<ContextUnit>): ContextUnit {
  return {
    id: 'CTX-001',
    type: 'decision',
    scope: {
      level: 'system',
      components: ['COMP-002'],
      applies_to: ['all_work'],
      temporal: 'always'
    },
    statement: 'Default statement',
    rationale: 'Default rationale',
    source: { origin: 'repository', references: ['ref'] },
    evidence: { kind: 'paraphrase', details: 'details' },
    validity: { state: 'confirmed', reviewed: '2026-02-01', review_interval_days: 30 },
    confidence: 'high',
    tags: [],
    related: [],
    last_reviewed: '2026-02-01',
    ...overrides
  };
}

function goal(overrides?: Partial<GoalEntry>): GoalEntry {
  return {
    id: 'GOAL-001',
    statement: 'Primary goal',
    level: 'primary',
    parent_goal: null,
    status: 'active',
    priority: 10,
    success_criteria: [],
    failure_modes: [],
    non_goals: [],
    related_context: [],
    metadata: { created: '2026-02-01', updated: '2026-02-01', owner: 'project', tags: [] },
    ...overrides
  };
}

function decision(overrides?: Partial<DecisionEntry>): DecisionEntry {
  return {
    id: 'DEC-001',
    title: 'Decision',
    type: 'architectural',
    status: 'decided',
    decision: { statement: 'Do X', rationale: 'Because' },
    context: { situation: 'S', constraints: [], goals_active: [], system_state: 'state' },
    alternatives: [],
    consequences: { expected: [], actual: [] },
    relationships: {
      components_affected: [],
      supersedes: null,
      superseded_by: null,
      related_decisions: []
    },
    timeline: {
      proposed: '2026-02-01',
      decided: '2026-02-01',
      implemented: '2026-02-01',
      reviewed: null
    },
    metadata: { decision_maker: 'agent', confidence: 'high', reversibility: 'easy', tags: [] },
    ...overrides
  };
}

function invariant(overrides?: Partial<InvariantEntry>): InvariantEntry {
  return {
    id: 'INV-001',
    name: 'Invariant',
    category: 'functional',
    subcategory: 'correctness',
    statement: { formal: 'f', informal: 'i' },
    scope: { components: [], operations: [] },
    verification: { method: 'm', automated: true, frequency: 'always' },
    violation: { detection: 'd', consequence: 'c', severity: 'high', recovery: 'r' },
    rationale: { why: 'w', origin: 'o' },
    ...overrides
  };
}

function component(overrides?: Partial<ComponentEntry>): ComponentEntry {
  return {
    id: 'COMP-001',
    name: 'Component',
    type: 'structural/module',
    status: 'active',
    stability: 'alpha',
    location: { path: '/src/', module: 'tooling' },
    purpose: { description: 'd', intent: 'i' },
    interfaces: { provides: [], requires: [] },
    relationships: { dependencies: [], dependents: [], related: [] },
    history: {
      created: '2026-02-01',
      created_by: 'ITER-001',
      last_modified: '2026-02-01',
      modification_count: 0
    },
    metadata: { tags: [], owner: 'project', notes: 'n' },
    ...overrides
  };
}

function iteration(overrides?: Partial<IterationRecord>): IterationRecord {
  return {
    id: 'ITER-001',
    objective: 'Iterate',
    status: 'completed',
    goals_served: [],
    decisions_created: [],
    components_touched: [],
    context_updated: [],
    start_state: {},
    changes: { files: [] },
    end_state: {},
    outcome: { success: true, unexpected_results: [] },
    timestamps: { started: '2026-02-01', completed: '2026-02-02' },
    tags: [],
    ...overrides
  };
}

describe('computeMetricsSummary', () => {
  it('counts overdue context reviews and missing goal context', () => {
    const context_units: ContextUnit[] = [
      unit({
        id: 'CTX-001',
        validity: { state: 'confirmed', reviewed: '2026-01-01', review_interval_days: 10 }
      }),
      unit({
        id: 'CTX-002',
        validity: { state: 'confirmed', reviewed: '2026-02-01', review_interval_days: 365 }
      })
    ];

    const goals: GoalEntry[] = [goal({ id: 'GOAL-001', related_context: [] })];
    const decisions: DecisionEntry[] = [decision()];
    const invariants: InvariantEntry[] = [invariant()];
    const components: ComponentEntry[] = [component()];
    const iterations: IterationRecord[] = [
      iteration({ timestamps: { started: '2026-02-01', completed: '2026-02-05' } })
    ];

    const summary = computeMetricsSummary({
      today: '2026-02-06',
      context_units,
      goals,
      decisions,
      invariants,
      components,
      iterations
    });

    expect(summary.context.total).toBe(2);
    expect(summary.context.overdue_reviews.count).toBe(1);
    expect(summary.context.overdue_reviews.units[0]?.id).toBe('CTX-001');

    expect(summary.goals.active).toBe(1);
    expect(summary.goals.active_missing_related_context).toBe(1);

    expect(summary.iterations.last_completed).toBe('2026-02-05');
    expect(summary.warnings).toContain('Context review overdue: 1');
    expect(summary.warnings).toContain('Active goals missing related_context: 1');
  });
});
