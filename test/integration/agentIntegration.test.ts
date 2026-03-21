import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as os from 'node:os';
import * as path from 'node:path';
import fs from 'node:fs/promises';
import { CadAgent } from '../../src/agent/agentFacade.js';
import { initializeScaffolding } from '../../src/cli/initCommands.js';
import { listLocalRuns, readRunSummary } from '../../src/agent/runStore.js';

describe('Agent Integration (End-to-End)', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-agent-test-'));

    // Setup boilerplate ContextOS structure
    await initializeScaffolding(
      {
        projectRoot: tmpDir,
        contextRoot: path.join(tmpDir, '.cad', 'Context'),
        iterationsRoot: path.join(tmpDir, '.cad', 'Iterations'),
        registriesRoot: path.join(tmpDir, '.cad', 'Context', 'registries')
      },
      { noIndex: true }
    );

    // The mock local agent expects `src/index.ts` to exist to apply the patch
    await fs.mkdir(path.join(tmpDir, 'src'), { recursive: true });
    await fs.writeFile(path.join(tmpDir, 'src', 'index.ts'), 'export {};\n', 'utf8');
  });

  afterEach(async () => {
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  it('should run CadAgent with mock provider and create verified local state', async () => {
    // Run CadAgent using the localAgent under the hood ('inplace' mode bypasses git)
    const result = await CadAgent.run({
      projectRoot: tmpDir,
      requirement: 'Add hello helper and export it',
      provider: 'mock',
      mode: 'inplace',
      validate: false // skip validation to speed up the mock test
    });

    expect(result.ok).toBe(true);
    expect(result.runId).toBeDefined();

    // Verify file changes (mock agent creates src/hello.ts and updates src/index.ts)
    const helloContent = await fs.readFile(path.join(tmpDir, 'src', 'hello.ts'), 'utf8');
    expect(helloContent).toContain('export function hello');

    const indexContent = await fs.readFile(path.join(tmpDir, 'src', 'index.ts'), 'utf8');
    expect(indexContent).toContain("export { hello } from './hello.js';");

    // Verify ContextOS local state was updated with run metadata
    const runs = await listLocalRuns(tmpDir);
    expect(runs.length).toBeGreaterThan(0);
    expect(runs.some((r) => r.id === result.runId)).toBe(true);

    const summary = await readRunSummary(tmpDir, result.runId);
    expect(summary).toBeDefined();
    expect(summary?.status).toBe('completed');
    expect(summary?.requirement).toContain('Add hello helper');
  });
});
