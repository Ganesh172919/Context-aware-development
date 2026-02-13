import { describe, expect, it } from 'vitest';
import {
  buildCognitionGraph,
  computeGraphMetrics,
  queryGraphNeighbors
} from '../src/cognition/graph.js';

describe('cognition graph', () => {
  it('builds deterministically for identical inputs', () => {
    const input = {
      generatedAt: '2026-02-13T00:00:00.000Z',
      context_units: [
        {
          id: 'CTX-001',
          type: 'decision',
          related: ['CTX-002'],
          scope_components: ['COMP-001']
        },
        {
          id: 'CTX-002',
          type: 'principle',
          related: [],
          scope_components: ['COMP-002']
        },
        {
          id: 'CTX-003',
          type: 'definition',
          related: [],
          scope_components: []
        }
      ],
      goals: [
        {
          id: 'GOAL-001',
          status: 'active',
          related_context: ['CTX-001']
        }
      ],
      decisions: [{ id: 'DEC-001', status: 'accepted', type: 'technical' }],
      invariants: [{ id: 'INV-001', category: 'architectural', severity: 'high' }],
      components: [
        {
          id: 'COMP-001',
          status: 'active',
          dependencies: ['COMP-002'],
          related: []
        },
        {
          id: 'COMP-002',
          status: 'active',
          dependencies: [],
          related: ['COMP-001']
        }
      ],
      iterations: [
        {
          id: 'ITER-001',
          status: 'completed',
          goals_served: ['GOAL-001'],
          decisions_created: ['DEC-001'],
          components_touched: ['COMP-001'],
          context_updated: ['CTX-001']
        }
      ],
      runtime: {
        task_sessions: [
          {
            id: 'TSK-AAAAAAAA',
            status: 'completed',
            context_package_ids: ['CTX-001'],
            context_ids: ['CTX-002']
          }
        ],
        feedback_events: [
          {
            id: 'FDB-AAAAAAAA',
            accepted_ids: ['CTX-001'],
            rejected_ids: ['CTX-003']
          }
        ],
        suggestions: [
          {
            id: 'SUG-AAAAAAAA',
            status: 'applied',
            draft_related: ['CTX-001'],
            applied_context_id: 'CTX-002'
          }
        ]
      }
    } as const;

    const first = buildCognitionGraph(input);
    const second = buildCognitionGraph(input);
    expect(first).toEqual(second);
    expect(first.version).toBe('cognition-graph.v1');
    expect(first.generated_at).toBe('2026-02-13T00:00:00.000Z');
  });

  it('creates required typed edges and computes coverage/orphans', () => {
    const graph = buildCognitionGraph({
      generatedAt: '2026-02-13T00:00:00.000Z',
      context_units: [
        {
          id: 'CTX-001',
          type: 'decision',
          related: ['CTX-002'],
          scope_components: ['COMP-001']
        },
        {
          id: 'CTX-002',
          type: 'definition',
          related: [],
          scope_components: []
        },
        {
          id: 'CTX-004',
          type: 'definition',
          related: [],
          scope_components: []
        }
      ],
      goals: [{ id: 'GOAL-001', status: 'active', related_context: ['CTX-001'] }],
      decisions: [{ id: 'DEC-001', status: 'accepted', type: 'technical' }],
      invariants: [],
      components: [
        {
          id: 'COMP-001',
          status: 'active',
          dependencies: ['COMP-002'],
          related: []
        },
        {
          id: 'COMP-002',
          status: 'active',
          dependencies: [],
          related: []
        }
      ],
      iterations: [
        {
          id: 'ITER-001',
          status: 'completed',
          goals_served: ['GOAL-001'],
          decisions_created: ['DEC-001'],
          components_touched: ['COMP-001'],
          context_updated: ['CTX-001']
        }
      ]
    });

    const edgeIds = new Set(graph.edges.map((edge) => edge.id));
    expect(edgeIds).toContain('GOAL_RELATED_CONTEXT:GOAL-001->CTX-001');
    expect(edgeIds).toContain('CTX_RELATED:CTX-001->CTX-002');
    expect(edgeIds).toContain('CTX_SCOPED_TO_COMPONENT:COMP-001->CTX-001');
    expect(edgeIds).toContain('COMP_DEPENDENCY:COMP-001->COMP-002');
    expect(edgeIds).toContain('ITER_GOAL_LINK:ITER-001->GOAL-001');
    expect(edgeIds).toContain('ITER_DECISION_LINK:ITER-001->DEC-001');
    expect(edgeIds).toContain('ITER_COMPONENT_LINK:ITER-001->COMP-001');
    expect(edgeIds).toContain('ITER_CONTEXT_LINK:ITER-001->CTX-001');

    const metrics = computeGraphMetrics(graph);
    expect(metrics.coverage.active_goals_total).toBe(1);
    expect(metrics.coverage.active_goals_with_context).toBe(1);
    expect(metrics.coverage.components_total).toBe(2);
    expect(metrics.coverage.components_with_context).toBe(1);
    expect(metrics.orphan_context_ids).toContain('CTX-004');
  });

  it('returns deterministic neighborhood subgraphs', () => {
    const graph = buildCognitionGraph({
      generatedAt: '2026-02-13T00:00:00.000Z',
      context_units: [
        {
          id: 'CTX-001',
          type: 'decision',
          related: ['CTX-002'],
          scope_components: []
        },
        {
          id: 'CTX-002',
          type: 'definition',
          related: [],
          scope_components: []
        }
      ],
      goals: [{ id: 'GOAL-001', status: 'active', related_context: ['CTX-001'] }],
      decisions: [],
      invariants: [],
      components: [],
      iterations: []
    });

    const neighbors = queryGraphNeighbors(graph, 'CTX-001', 1);
    expect(neighbors.start_id).toBe('CTX-001');
    expect(neighbors.depth).toBe(1);
    expect(neighbors.nodes.map((node) => node.id)).toEqual(['CTX-001', 'CTX-002', 'GOAL-001']);
    expect(neighbors.edges.map((edge) => edge.id)).toEqual([
      'CTX_RELATED:CTX-001->CTX-002',
      'GOAL_RELATED_CONTEXT:GOAL-001->CTX-001'
    ]);
  });
});
