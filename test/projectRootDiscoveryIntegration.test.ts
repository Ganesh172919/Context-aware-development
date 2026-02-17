/**
 * Integration tests for project-root discovery / monorepo-friendly execution.
 *
 * Validates `.cad/project.json` walk-up behavior: running `cad` from a nested
 * directory should still target the same stores as running from project root.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { describe, expect, it } from 'vitest';
import { runNode } from './helpers/exec.js';

describe.sequential('project root discovery', () => {
  it('runs ctx/check from a nested folder using .cad/project.json discovery', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-project-root-'));
    try {
      const repoRoot = process.cwd();
      const tsxCli = path.resolve(repoRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs');
      const srcCli = path.resolve(repoRoot, 'src', 'cli.ts');

      const runCad = (args: string[], cwd: string) =>
        runNode([tsxCli, srcCli, ...args], { cwd, timeoutMs: 60_000 });

      await runCad(['init'], tmpRoot);
      await fs.access(path.join(tmpRoot, '.cad', 'project.json'));

      const nested = path.join(tmpRoot, 'packages', 'demo-app');
      await fs.mkdir(nested, { recursive: true });

      const listAtRoot = await runCad(['ctx', 'list', '--json'], tmpRoot);
      const listAtNested = await runCad(['ctx', 'list', '--json'], nested);

      const rootPayload = JSON.parse(listAtRoot.stdout) as
        | Array<{ id: string }>
        | { units?: Array<{ id: string }> };
      const nestedPayload = JSON.parse(listAtNested.stdout) as
        | Array<{ id: string }>
        | { units?: Array<{ id: string }> };
      const unitsRoot = Array.isArray(rootPayload) ? rootPayload : (rootPayload.units ?? []);
      const unitsNested = Array.isArray(nestedPayload)
        ? nestedPayload
        : (nestedPayload.units ?? []);

      expect(unitsRoot.map((unit) => unit.id)).toEqual(unitsNested.map((unit) => unit.id));
      expect(unitsNested.some((unit) => unit.id === 'CTX-001')).toBe(true);

      const checkRoot = JSON.parse((await runCad(['check', '--json'], tmpRoot)).stdout) as {
        ok?: boolean;
        cache_hit?: boolean;
      };
      const checkNested = JSON.parse((await runCad(['check', '--json'], nested)).stdout) as {
        ok?: boolean;
        cache_hit?: boolean;
      };

      expect(checkRoot.ok).toBe(true);
      expect(checkNested.ok).toBe(true);
      expect(typeof checkNested.cache_hit).toBe('boolean');

      await fs.access(path.join(tmpRoot, '.cad', 'cache', 'store-snapshot.json'));
      await expect(fs.access(path.join(nested, '.cad'))).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  }, 90_000);
});
