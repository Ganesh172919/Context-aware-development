import { describe, expect, it } from 'vitest';
import {
  classifyRunFailureDirective,
  estimateRunUsageFromExecution
} from '../src/lib/jobs/processors/agentRuns';

describe('agent run processor helpers', () => {
  it('classifies fail directives deterministically', () => {
    expect(classifyRunFailureDirective('implement feature #force-fail', 1, 2)).toContain(
      '#force-fail'
    );
    expect(classifyRunFailureDirective('implement feature #fail-once', 1, 2)).toContain(
      '#fail-once'
    );
    expect(classifyRunFailureDirective('implement feature #fail-once', 2, 2)).toBeNull();
    expect(classifyRunFailureDirective('normal requirement', 1, 2)).toBeNull();
  });

  it('estimates positive usage dimensions from run shape', () => {
    const usage = estimateRunUsageFromExecution({
      requirement: 'Add billing overage notifications and queue workers',
      attempt: 2,
      taskCount: 5
    });
    expect(usage.requestCount).toBe(1);
    expect(usage.inputTokens).toBeGreaterThan(0);
    expect(usage.outputTokens).toBeGreaterThan(0);
    expect(usage.computeMillis).toBeGreaterThan(0);
  });
});
