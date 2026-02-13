/**
 * Unit tests for repository metrics computation.
 */
import { describe, expect, it } from 'vitest';
import type { ComponentEntry } from '../src/component-registry/componentSchema.js';
import type { ContextUnit } from '../src/context-engine/contextUnitSchema.js';
import type { DecisionEntry } from '../src/decision-recorder/decisionSchema.js';
import type { GoalEntry } from '../src/goal-tracker/goalSchema.js';
import type { InvariantEntry } from '../src/invariant-guardian/invariantSchema.js';
import type { IterationRecord } from '../src/iteration-memory/iterationSchema.js';
import type { ProductivityEvent, TaskSession } from '../src/runtime/taskSession.js';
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

function taskSession(overrides?: Partial<TaskSession>): TaskSession {
  return {
    id: 'TSK-AAAAAAAA',
    status: 'completed',
    task: 'Default task',
    strategy: 'adaptive-v1',
    created_at: '2026-02-01T10:00:00.000Z',
    updated_at: '2026-02-01T11:00:00.000Z',
    started_on: '2026-02-01',
    completed_on: '2026-02-01',
    outcome_success: true,
    active_goal_ids: ['GOAL-001'],
    context_package_ids: ['CTX-001'],
    checkpoint_history: [],
    decision_ids: ['DEC-001'],
    context_ids: ['CTX-001'],
    ...overrides
  };
}

function productivityEvent(overrides?: Partial<ProductivityEvent>): ProductivityEvent {
  return {
    id: 'PEV-AAAAAAAA',
    recorded_at: '2026-02-01T10:30:00.000Z',
    type: 'task_start',
    session_id: 'TSK-AAAAAAAA',
    task: 'Default task',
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
    expect(summary.goals.broken_related_context_links).toBe(0);
    expect(summary.goals.linked_overdue_context).toBe(0);

    expect(summary.iterations.last_completed).toBe('2026-02-05');
    expect(summary.warnings).toContain('Context review overdue: 1');
    expect(summary.warnings).toContain('Active goals missing related_context: 1');
    expect(summary.warnings).toContain('No task sessions recorded');
    expect(summary.warnings).toContain('No retrieval feedback events recorded');
  });

  it('computes task session and productivity summaries', () => {
    const summary = computeMetricsSummary({
      today: '2026-02-11',
      context_units: [unit()],
      goals: [goal({ related_context: ['CTX-001'] })],
      decisions: [decision()],
      invariants: [invariant()],
      components: [component()],
      iterations: [iteration({ timestamps: { started: '2026-02-09', completed: '2026-02-10' } })],
      task_sessions: [
        taskSession({
          id: 'TSK-AAAAAAAA',
          status: 'completed',
          completed_on: '2026-02-10',
          plan_summary: {
            family: 'general',
            pre_steps: 3,
            action_steps: 1,
            post_steps: 3,
            checklist_items: 9,
            evidence_hooks: 2
          },
          protocol_events: [
            { type: 'invariants_checked', at: '2026-02-10T09:00:00.000Z' },
            { type: 'changes_executed', at: '2026-02-10T10:00:00.000Z' },
            { type: 'tests_run', at: '2026-02-10T11:00:00.000Z' },
            { type: 'session_closed', at: '2026-02-10T12:00:00.000Z' }
          ]
        }),
        taskSession({ id: 'TSK-BBBBBBBB', status: 'abandoned', completed_on: undefined }),
        taskSession({
          id: 'TSK-CCCCCCCC',
          status: 'in_progress',
          completed_on: undefined,
          protocol_events: [{ type: 'invariants_checked', at: '2026-02-10T12:30:00.000Z' }]
        })
      ],
      productivity_events: [
        productivityEvent({
          id: 'PEV-AAAAAAAA',
          type: 'task_start',
          recorded_at: '2026-02-10T10:00:00.000Z'
        }),
        productivityEvent({
          id: 'PEV-BBBBBBBB',
          type: 'task_checkpoint',
          recorded_at: '2026-02-10T11:00:00.000Z'
        }),
        productivityEvent({
          id: 'PEV-CCCCCCCC',
          type: 'task_close',
          recorded_at: '2026-02-10T12:00:00.000Z'
        })
      ]
    });

    expect(summary.task_sessions.total).toBe(3);
    expect(summary.task_sessions.completed).toBe(1);
    expect(summary.task_sessions.abandoned).toBe(1);
    expect(summary.task_sessions.in_progress).toBe(1);
    expect(summary.task_sessions.completion_rate).toBeCloseTo(1 / 3, 6);
    expect(summary.task_sessions.last_completed).toBe('2026-02-10');
    expect(summary.protocol_compliance.sessions_with_plan_summary).toBe(1);
    expect(summary.protocol_compliance.sessions_with_protocol_events).toBe(2);
    expect(summary.protocol_compliance.sessions_full_protocol).toBe(1);
    expect(summary.protocol_compliance.full_protocol_rate).toBeCloseTo(1 / 3, 6);
    expect(summary.protocol_compliance.event_occurrences.invariants_checked).toBe(2);
    expect(summary.protocol_compliance.event_session_coverage.tests_run).toBeCloseTo(1 / 3, 6);

    expect(summary.productivity.events).toBe(3);
    expect(summary.productivity.by_type.task_start).toBe(1);
    expect(summary.productivity.by_type.task_checkpoint).toBe(1);
    expect(summary.productivity.by_type.task_close).toBe(1);
    expect(summary.productivity.last_event_at).toBe('2026-02-10T12:00:00.000Z');
  });

  it('emits adoption warnings when no iterations, sessions, or feedback exist', () => {
    const summary = computeMetricsSummary({
      today: '2026-02-11',
      context_units: [unit()],
      goals: [goal({ related_context: ['CTX-001'] })],
      decisions: [decision()],
      invariants: [invariant()],
      components: [component()],
      iterations: []
    });

    expect(summary.iterations.total).toBe(0);
    expect(summary.task_sessions.total).toBe(0);
    expect(summary.retrieval.feedback_events).toBe(0);
    expect(summary.warnings).toContain('No iteration records found');
    expect(summary.warnings).toContain('No task sessions recorded');
    expect(summary.warnings).toContain('No retrieval feedback events recorded');
  });
});
