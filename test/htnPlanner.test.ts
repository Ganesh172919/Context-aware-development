import { describe, expect, it } from 'vitest';
import { planTask, renderTaskPlanMarkdown } from '../src/planning/htnPlanner.js';

describe('htn planner', () => {
  it('produces deterministic plans for identical inputs', () => {
    const input = {
      task: 'Refactor bundle import runtime merge logic',
      family: 'refactor' as const,
      generatedAt: '2026-02-13T00:00:00.000Z',
      goals: [{ id: 'GOAL-001', statement: 'Improve merge reliability' }],
      invariants: [{ id: 'INV-001', category: 'correctness', severity: 'high' }],
      components: [{ id: 'COMP-001', status: 'active', dependencies: ['COMP-002'] }],
      graphMetrics: {
        orphan_context_ids: ['CTX-404'],
        hotspots: [{ id: 'CTX-001', total_degree: 12 }]
      }
    };

    const first = planTask(input);
    const second = planTask(input);
    expect(first).toEqual(second);
    expect(first.summary.family).toBe('refactor');
    expect(first.summary.pre_steps).toBeGreaterThan(0);
    expect(first.summary.post_steps).toBeGreaterThan(0);
  });

  it('renders stable markdown with deterministic step ids', () => {
    const plan = planTask({
      task: 'Investigate failing invariant checks',
      generatedAt: '2026-02-13T00:00:00.000Z'
    });
    const markdown = renderTaskPlanMarkdown(plan);
    expect(markdown).toContain('# Task Plan');
    expect(markdown).toContain('## PRE');
    expect(markdown).toContain('## ACTION');
    expect(markdown).toContain('## POST');
    expect(markdown).toContain('PLN-');
  });
});
