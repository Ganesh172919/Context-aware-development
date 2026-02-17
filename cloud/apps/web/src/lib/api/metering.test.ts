import { describe, expect, it } from 'vitest';
import { hourBucketIsoUtc, minuteBucketIsoUtc, monthBucketUtc } from './metering';

describe('metering buckets', () => {
  it('computes UTC-aligned buckets', () => {
    const date = new Date('2026-02-17T12:34:56.789Z');
    expect(minuteBucketIsoUtc(date)).toBe('2026-02-17T12:34:00.000Z');
    expect(hourBucketIsoUtc(date)).toBe('2026-02-17T12:00:00.000Z');
    expect(monthBucketUtc(date)).toBe('2026-02-01');
  });
});
