import { describe, expect, it } from 'vitest';
import { buildAgentRunPlan } from '../src/lib/agent/runPlanner';

describe('buildAgentRunPlan', () => {
  it('builds deterministic 5-phase plan with ordered tasks', () => {
    const requirement = 'Refactor the billing module and improve test coverage';
    const plan = buildAgentRunPlan({ requirement });

    expect(plan.family).toBe('refactor');
    expect(plan.tasks).toHaveLength(5);
    expect(plan.tasks[0]?.order).toBe(1);
    expect(plan.tasks[4]?.phase).toBe('hardening');
    expect(plan.tasks.every((task) => task.id.startsWith('agt_'))).toBe(true);
  });

  it('classifies high-risk requirements', () => {
    const plan = buildAgentRunPlan({
      requirement: 'Implement enterprise multi-region migration and security controls'
    });
    expect(plan.riskProfile).toBe('high');
  });
});
