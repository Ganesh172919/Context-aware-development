/**
 * Tests for invariant check caching / store snapshot behavior.
 */
import { describe, expect, it } from 'vitest';
import { collectInvariantCheckResults } from '../src/cli/invariantCommands.js';

describe('invariant check cache parity', () => {
  it('returns equivalent check statuses with and without cache', async () => {
    const direct = await collectInvariantCheckResults({ useCache: false });
    const cached = await collectInvariantCheckResults({ useCache: true });

    expect(direct.ok).toBe(true);
    expect(cached.ok).toBe(true);
    expect(cached.results.map((item) => ({ name: item.name, ok: item.ok }))).toEqual(
      direct.results.map((item) => ({ name: item.name, ok: item.ok }))
    );
  });
});
