/**
 * Docs generation determinism tests.
 *
 * Guards that running docs generators is idempotent on identical repo state.
 */
import { describe, expect, it } from 'vitest';
import { runNode } from './helpers/exec.js';

async function runGenerateCheck(): Promise<void> {
  await runNode(['scripts/docs/generate-all.mjs', '--check'], {
    maxBuffer: 10 * 1024 * 1024,
    timeoutMs: 180_000
  });
}

describe('generated docs determinism', () => {
  it('requires no generated-doc updates on repeated checks', async () => {
    await expect(runGenerateCheck()).resolves.toBeUndefined();
    await expect(runGenerateCheck()).resolves.toBeUndefined();
  }, 360_000);
});
