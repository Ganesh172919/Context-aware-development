/**
 * Integration tests for `cad gate`.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runCadCli, runNodeExpectFailure } from './helpers/exec.js';

const tempDirs: string[] = [];

async function createTempRoot(prefix: string): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(root);
  return root;
}

async function runCadCliExpectFailure(args: string[]): Promise<{ stdout: string; stderr: string }> {
  const cwd = process.cwd();
  const distCli = path.resolve(cwd, 'dist', 'cli.js');
  try {
    await fs.access(distCli);
    return runNodeExpectFailure([distCli, ...args], { cwd, timeoutMs: 40_000 });
  } catch {
    const tsxCli = path.resolve(cwd, 'node_modules', 'tsx', 'dist', 'cli.mjs');
    return runNodeExpectFailure([tsxCli, 'src/cli.ts', ...args], { cwd, timeoutMs: 40_000 });
  }
}

describe.sequential('cad gate', () => {
  afterEach(async () => {
    while (tempDirs.length > 0) {
      const next = tempDirs.pop();
      if (!next) continue;
      await fs.rm(next, { recursive: true, force: true });
    }
  });

  it('passes in a freshly initialized repository', async () => {
    const root = await createTempRoot('cad-gate-pass-');
    await runCadCli(['init', '--project-root', root], { timeoutMs: 40_000 });

    const res = await runCadCli(['gate', '--project-root', root, '--json'], { timeoutMs: 40_000 });
    const parsed = JSON.parse(res.stdout) as {
      ok: boolean;
      checks: Array<{ name: string; ok: boolean }>;
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.checks.some((entry) => entry.name === 'invariant_check' && entry.ok)).toBe(true);
  }, 60_000);

  it('fails when docs check command fails', async () => {
    const root = await createTempRoot('cad-gate-docs-fail-');
    await runCadCli(['init', '--project-root', root], { timeoutMs: 40_000 });

    const failed = await runCadCliExpectFailure([
      'gate',
      '--project-root',
      root,
      '--docs',
      '--docs-command',
      'node -e "process.exit(1)"',
      '--json'
    ]);
    const parsed = JSON.parse(failed.stdout) as {
      ok: boolean;
      checks: Array<{ name: string; ok: boolean }>;
      docs?: { ok: boolean; exit_code: number };
    };
    expect(parsed.ok).toBe(false);
    expect(parsed.checks.some((entry) => entry.name === 'docs_drift_check' && !entry.ok)).toBe(
      true
    );
    expect(parsed.docs?.ok).toBe(false);
    expect(parsed.docs?.exit_code).toBe(1);
  }, 60_000);
});
