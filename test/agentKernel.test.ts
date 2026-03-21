import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runKernel } from '../src/agent/kernel/index.js';
import { initializeScaffolding } from '../src/cli/initCommands.js';

describe('agent kernel', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-agent-kernel-'));

    await initializeScaffolding(
      {
        projectRoot: tmpDir,
        contextRoot: path.join(tmpDir, '.cad', 'Context'),
        iterationsRoot: path.join(tmpDir, '.cad', 'Iterations'),
        registriesRoot: path.join(tmpDir, '.cad', 'Context', 'registries')
      },
      { noIndex: true }
    );

    await fs.mkdir(path.join(tmpDir, 'src'), { recursive: true });
    await fs.writeFile(path.join(tmpDir, 'src', 'index.ts'), 'export {};\n', 'utf8');
  });

  afterEach(async () => {
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  it('delegates to the local agent and applies mock changes in place', async () => {
    const result = await runKernel({
      projectRoot: tmpDir,
      requirement: 'Add hello helper and export it',
      provider: 'mock',
      mode: 'inplace',
      validate: false
    });

    expect(result.ok).toBe(true);
    expect(result.summary.status).toBe('completed');

    const helloContent = await fs.readFile(path.join(tmpDir, 'src', 'hello.ts'), 'utf8');
    expect(helloContent).toContain('export function hello');

    const indexContent = await fs.readFile(path.join(tmpDir, 'src', 'index.ts'), 'utf8');
    expect(indexContent).toContain("export { hello } from './hello.js';");
  });
});
