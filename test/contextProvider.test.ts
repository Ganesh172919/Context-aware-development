import { describe, expect, it } from 'vitest';
import { ContextProvider } from '../src/cad-sdk/contextProvider.js';

describe('ContextProvider (cad-sdk)', () => {
  it('builds a package from the repo stores', async () => {
    const provider = new ContextProvider({ projectRoot: process.cwd() });
    const pkg = await provider.buildPackage({ task: 'goal alignment' });
    expect(pkg.units.length).toBeGreaterThan(0);
    expect(pkg.goals.some((g) => g.id === 'GOAL-001')).toBe(true);
  });
});
