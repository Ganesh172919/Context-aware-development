import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { describe, expect, it } from 'vitest';
import { runNode } from './helpers/exec.js';

describe('cad plugins run (local permission sandbox)', () => {
  it('executes a plugin entrypoint and returns structured JSON output', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-plugin-run-'));
    const entry = path.join(tmpRoot, 'plugin.mjs');
    await fs.writeFile(
      entry,
      [
        'export async function run(input, ctx) {',
        '  return { received: input, projectRoot: ctx.projectRoot, ok: true };',
        '}',
        ''
      ].join('\n'),
      'utf8'
    );

    const cli = path.resolve(process.cwd(), 'dist', 'cli.js');
    const { stdout } = await runNode(
      [
        cli,
        'plugins',
        'run',
        '--entry',
        'plugin.mjs',
        '--input',
        JSON.stringify({ n: 1 }),
        '--json'
      ],
      { cwd: tmpRoot, timeoutMs: 60_000 }
    );

    const parsed = JSON.parse(stdout) as {
      ok: boolean;
      output?: unknown;
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.output).toMatchObject({ received: { n: 1 }, ok: true });
  });
});
