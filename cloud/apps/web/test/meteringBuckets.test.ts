import { describe, expect, it } from 'vitest';
import { hourBucketIsoUtc, minuteBucketIsoUtc, monthBucketUtc } from '../src/lib/api/metering';

describe('metering buckets', () => {
  it('computes month bucket in UTC', () => {
    const date = new Date('2026-02-17T12:34:56.789Z');
    expect(monthBucketUtc(date)).toBe('2026-02-01');
  });

  it('computes minute bucket ISO in UTC', () => {
    const date = new Date('2026-02-17T12:34:56.789Z');
    expect(minuteBucketIsoUtc(date)).toBe('2026-02-17T12:34:00.000Z');
  });

  it('computes hour bucket ISO in UTC', () => {
    const date = new Date('2026-02-17T12:34:56.789Z');
    expect(hourBucketIsoUtc(date)).toBe('2026-02-17T12:00:00.000Z');
  });
});
