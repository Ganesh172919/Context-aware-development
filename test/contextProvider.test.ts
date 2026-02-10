import { describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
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

  it('supports suggestion, feedback, and doctor utility methods', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-sdk-provider-'));
    try {
      const provider = new ContextProvider({ projectRoot: process.cwd() });
      const suggestions = await provider.suggestContext({
        fromDiff: true,
        suggestionsDir: path.join(tempDir, 'suggestions')
      });
      expect(Array.isArray(suggestions.suggestions)).toBe(true);

      const feedback = await provider.recordRetrievalFeedback(
        {
          task: 'sdk utility test',
          accepted_ids: ['CTX-012'],
          rejected_ids: [],
          strategy: 'legacy'
        },
        { filePath: path.join(tempDir, 'events.jsonl') }
      );
      expect(feedback.id).toMatch(/^FDB-/);

      const doctor = await provider.runContextDoctor({ maxFindings: 5 });
      expect(typeof doctor.summary.total).toBe('number');
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });
});
