import { describe, expect, it } from 'vitest';
import { resolveCachePolicy } from '../src/runtime/cachePolicy.js';

describe('cache policy', () => {
  it('defaults to read-write when no flag/env is provided', () => {
    expect(resolveCachePolicy(undefined, {})).toBe('read-write');
  });

  it('reads CAD_CACHE_POLICY from env', () => {
    expect(resolveCachePolicy(undefined, { CAD_CACHE_POLICY: 'read-only' })).toBe('read-only');
  });

  it('prefers explicit flag over env', () => {
    expect(
      resolveCachePolicy('read-write', {
        CAD_CACHE_POLICY: 'read-only'
      })
    ).toBe('read-write');
  });

  it('throws on invalid values', () => {
    expect(() => resolveCachePolicy('bad-policy', {})).toThrow(/read-write\|read-only/i);
    expect(() => resolveCachePolicy(undefined, { CAD_CACHE_POLICY: 'bad-policy' })).toThrow(
      /read-write\|read-only/i
    );
  });
});
