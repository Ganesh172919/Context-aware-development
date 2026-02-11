/**
 * Tests for Invariant Store (registry parsing + validation).
 */
import { describe, expect, it } from 'vitest';
import { InvariantStore } from '../src/invariant-guardian/invariantStore.js';

describe('InvariantStore', () => {
  it('validates the repo invariants registry', async () => {
    const store = new InvariantStore();
    const result = await store.validate();
    expect(result.ok).toBe(true);
  });

  it('lists known invariants', async () => {
    const store = new InvariantStore();
    const invariants = await store.list();
    expect(invariants.some((i) => i.id === 'INV-002')).toBe(true);
  });
});
