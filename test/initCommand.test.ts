/**
 * Tests for `cad init` scaffolding behavior.
 *
 * Guards "no overwrite" semantics and that the generated scaffold passes validation.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { describe, expect, it } from 'vitest';
import { runNode } from './helpers/exec.js';
import { ContextStore } from '../src/context-engine/contextStore.js';
import { ComponentStore } from '../src/component-registry/componentStore.js';

describe.sequential('cad init', () => {
  it('bootstraps required scaffolding and passes invariant checks', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-init-'));
    try {
      const repoRoot = process.cwd();
      const distCli = path.resolve(repoRoot, 'dist', 'cli.js');
      const tsxCli = path.resolve(repoRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs');

      const runCad = async (args: string[]) => {
        try {
          await fs.access(distCli);
          return runNode([distCli, ...args], { cwd: tmpRoot });
        } catch {
          return runNode([tsxCli, 'src/cli.ts', ...args], { cwd: tmpRoot });
        }
      };

      await runCad(['init']);

      const requiredFiles = [
        '.cad/project.json',
        '.cad/config.yaml',
        '.cad/secrets.example.json',
        'Context/seed_context.md',
        'Context/README.md',
        'Context/index.md',
        'Iterations/README.md',
        'Iterations/index.md',
        'agent-cognition-research/registries/goals_registry.md',
        'agent-cognition-research/registries/decision_history.md',
        'agent-cognition-research/registries/invariants_registry.md',
        'agent-cognition-research/registries/component_registry.md'
      ];
      for (const relPath of requiredFiles) {
        await fs.access(path.join(tmpRoot, relPath));
      }

      // config.json must NOT exist (replaced by config.yaml)
      await expect(fs.access(path.join(tmpRoot, '.cad', 'config.json'))).rejects.toThrow();
      // secrets.json must NOT be created (only the example template)
      await expect(fs.access(path.join(tmpRoot, '.cad', 'secrets.json'))).rejects.toThrow();

      const components = await new ComponentStore({
        registryPath: path.join(
          tmpRoot,
          'agent-cognition-research',
          'registries',
          'component_registry.md'
        )
      }).list();
      expect(components.some((entry) => entry.id === 'COMP-001')).toBe(true);

      const contextUnits = await new ContextStore({
        rootDir: path.join(tmpRoot, 'Context')
      }).list();
      const seed = contextUnits.find((unit) => unit.id === 'CTX-001');
      expect(seed?.scope.components).toEqual(['COMP-001']);

      const check = await runCad(['check', '--json']);
      const checkJson = JSON.parse(check.stdout) as { ok?: boolean };
      expect(checkJson.ok).toBe(true);
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  }, 60_000);
});
