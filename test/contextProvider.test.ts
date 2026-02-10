import { describe, expect, it } from 'vitest';
import { ContextProvider } from '../src/cad-sdk/contextProvider.js';

describe('ContextProvider (cad-sdk)', () => {
  it('builds a package from the repo stores', async () => {
    const provider = new ContextProvider({ projectRoot: process.cwd() });
    const pkg = await provider.buildPackage({ task: 'goal alignment' });
    expect(pkg.units.length).toBeGreaterThan(0);
    expect(pkg.goals.some((g) => g.id === 'GOAL-001')).toBe(true);
  });

  it('supports diagnostics and retrieval weight overrides', async () => {
    const provider = new ContextProvider({ projectRoot: process.cwd() });
    const pkg = await provider.buildPackage({
      task: 'context package retrieval',
      diagnostics: true,
      retrievalWeights: { task_token: 25 }
    });

    expect(pkg.diagnostics).toBeTruthy();
    expect(pkg.diagnostics?.weights.task_token).toBe(25);
    expect(pkg.units.length).toBeGreaterThan(0);
  });

  it('throws when an explicit goal id is not found', async () => {
    const provider = new ContextProvider({ projectRoot: process.cwd() });
    await expect(provider.buildPackage({ goalIds: ['GOAL-999999'] })).rejects.toThrow(
      'Goal not found'
    );
  });

  it('builds ids and yaml output formats', async () => {
    const provider = new ContextProvider({ projectRoot: process.cwd() });

    const ids = await provider.buildPackageText({ task: 'goal alignment', format: 'ids' });
    const firstId = ids.trim().split(/\r?\n/)[0];
    expect(firstId).toMatch(/^CTX-\d{3}$/);

    const yaml = await provider.buildPackageText({ task: 'goal alignment', format: 'yaml' });
    expect(yaml.startsWith('---\n')).toBe(true);
    expect(yaml).toContain('\nid: CTX-');
  });

  it('rejects unsupported output formats', async () => {
    const provider = new ContextProvider({ projectRoot: process.cwd() });
    await expect(provider.buildPackageText({ format: 'markdown' as never })).rejects.toThrow(
      'Invalid format'
    );
  });
});
