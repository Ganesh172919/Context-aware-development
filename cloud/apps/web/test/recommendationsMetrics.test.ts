import { describe, expect, it } from 'vitest';
import {
  resolveApiRequestUsage,
  usageRowsToMetricMap
} from '../src/lib/api/recommendationsMetrics';

describe('recommendations metric helpers', () => {
  it('uses requests metric when present', () => {
    const usageByMetric = usageRowsToMetricMap([
      { metric: 'requests', quantity: 1200 },
      { metric: 'api_requests', quantity: 900 }
    ]);
    const resolved = resolveApiRequestUsage(usageByMetric);
    expect(resolved.metric).toBe('requests');
    expect(resolved.quantity).toBe(1200);
  });

  it('falls back to api_requests metric for legacy ledger rows', () => {
    const usageByMetric = usageRowsToMetricMap([{ metric: 'api_requests', quantity: 42 }]);
    const resolved = resolveApiRequestUsage(usageByMetric);
    expect(resolved.metric).toBe('api_requests');
    expect(resolved.quantity).toBe(42);
  });

  it('aggregates duplicate rows for a single metric key', () => {
    const usageByMetric = usageRowsToMetricMap([
      { metric: 'requests', quantity: 10 },
      { metric: 'requests', quantity: 5 }
    ]);
    expect(usageByMetric.get('requests')).toBe(15);
  });
});
