import { describe, expect, it } from 'vitest';
import {
  computeUsageLedgerIncrements,
  monthBucketUtc,
  normalizeUsageDimensions,
  resolveUsagePricing
} from '../src/lib/api/usageCost';

describe('usageCost helpers', () => {
  it('normalizes negative dimensions to zero', () => {
    const dims = normalizeUsageDimensions({
      requestCount: -1,
      inputTokens: -5,
      outputTokens: 10
    });
    expect(dims.requestCount).toBe(0);
    expect(dims.inputTokens).toBe(0);
    expect(dims.outputTokens).toBe(10);
  });

  it('computes ledger increments for metered dimensions', () => {
    const pricing = resolveUsagePricing('pro');
    const increments = computeUsageLedgerIncrements(
      {
        requestCount: 20,
        inputTokens: 1000,
        outputTokens: 600,
        computeMillis: 300
      },
      pricing
    );

    expect(increments.length).toBeGreaterThanOrEqual(3);
    expect(increments.every((entry) => entry.quantity > 0)).toBe(true);
    expect(increments.some((entry) => entry.metric === 'input_tokens')).toBe(true);
  });

  it('creates UTC month buckets', () => {
    expect(monthBucketUtc(new Date('2026-02-17T23:59:59.000Z'))).toBe('2026-02-01');
  });
});
