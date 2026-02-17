import { describe, expect, it } from 'vitest';
import { calculateJobRetryDelaySeconds } from '../src/lib/jobs/queue';

describe('job queue retry backoff', () => {
  it('grows exponentially and caps at 10 minutes', () => {
    expect(calculateJobRetryDelaySeconds(1)).toBe(15);
    expect(calculateJobRetryDelaySeconds(2)).toBe(30);
    expect(calculateJobRetryDelaySeconds(3)).toBe(60);
    expect(calculateJobRetryDelaySeconds(4)).toBe(120);
    expect(calculateJobRetryDelaySeconds(8)).toBe(600);
    expect(calculateJobRetryDelaySeconds(20)).toBe(600);
  });
});
