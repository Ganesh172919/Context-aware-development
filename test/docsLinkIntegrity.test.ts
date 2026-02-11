/**
 * Docs link integrity tests.
 *
 * A lightweight guardrail that mirrors the link checker used in docs CI gates.
 */
import { describe, expect, it } from 'vitest';
import { runNode as runNodeHelper } from './helpers/exec.js';

async function runNode(args: string[]): Promise<{ stdout: string; stderr: string }> {
  return runNodeHelper(args, { maxBuffer: 10 * 1024 * 1024, timeoutMs: 30_000 });
}

describe('documentation integrity checks', () => {
  it('has no broken internal markdown links', async () => {
    await expect(runNode(['scripts/docs/check-links.mjs', '--enforce'])).resolves.toBeDefined();
  }, 20000);

  it('has no broken markdown anchors', async () => {
    await expect(runNode(['scripts/docs/check-anchors.mjs', '--enforce'])).resolves.toBeDefined();
  }, 20000);
});
