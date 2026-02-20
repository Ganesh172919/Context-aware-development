import { describe, expect, it } from 'vitest';
import { routeModel } from '../src/lib/agent/modelRouter';

describe('routeModel', () => {
  it('routes free plan away from expensive models', () => {
    const selected = routeModel({
      plan: 'free',
      preference: 'quality',
      requiresCodeGeneration: true,
      requiresLongContext: true
    });

    expect(selected.provider).not.toBe('openai');
    expect(
      selected.estimatedInputCostMicros + selected.estimatedOutputCostMicros
    ).toBeLessThanOrEqual(20);
  });

  it('allows higher-quality model selection for paid plans', () => {
    const selected = routeModel({
      plan: 'enterprise',
      preference: 'quality',
      requiresCodeGeneration: true,
      requiresLongContext: true
    });

    expect(selected.model.length).toBeGreaterThan(0);
    expect(selected.rationale).toContain('plan=enterprise');
  });
});
