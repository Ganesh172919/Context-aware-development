import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { describe, expect, it } from 'vitest';
import { runNode } from './helpers/exec.js';

describe('cad agent local run (mock provider)', () => {
  it('applies a patch, runs validations, and writes run artifacts', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-agent-mock-'));
    await fs.mkdir(path.join(tmpRoot, 'src'), { recursive: true });

    await fs.writeFile(
      path.join(tmpRoot, 'package.json'),
      `${JSON.stringify(
        {
          name: 'cad-agent-mock',
          version: '1.0.0',
          type: 'module',
          scripts: {
            test: 'node -e "process.exit(0)"'
          }
        },
        null,
        2
      )}\n`,
      'utf8'
    );

    await fs.writeFile(
      path.join(tmpRoot, 'src', 'index.ts'),
      'export const meaning = 42;\n',
      'utf8'
    );

    const cli = path.resolve(process.cwd(), 'dist', 'cli.js');

    await runNode([cli, 'init', '--no-index'], { cwd: tmpRoot, timeoutMs: 120_000 });

    const { stdout } = await runNode(
      [cli, 'agent', 'local', 'run', '--requirement', 'Add a hello helper and export it', '--json'],
      {
        cwd: tmpRoot,
        timeoutMs: 120_000,
        env: {
          ...process.env,
          CAD_LLM_PROVIDER: 'mock',
          CAD_MOCK_LLM_SCENARIO: 'local_agent_smoke_v1'
        }
      }
    );

    const parsed = JSON.parse(stdout) as {
      ok: boolean;
      run_id: string;
      run_dir: string;
      summary: { status: string };
    };

    expect(parsed.ok).toBe(true);
    expect(parsed.run_id.length).toBeGreaterThan(10);
    expect(parsed.summary.status).toBe('completed');

    await fs.access(path.join(parsed.run_dir, 'run.json'));
    await fs.access(path.join(parsed.run_dir, 'events.jsonl'));
    await fs.access(path.join(parsed.run_dir, 'evidence.json'));
    await fs.access(path.join(parsed.run_dir, 'patch.diff'));

    const indexNext = await fs.readFile(path.join(tmpRoot, 'src', 'index.ts'), 'utf8');
    expect(indexNext).toContain("export { hello } from './hello.js';");
    await fs.access(path.join(tmpRoot, 'src', 'hello.ts'));
  }, 180_000);
});
