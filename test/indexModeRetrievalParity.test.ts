import { describe, expect, it } from 'vitest';
import { runCadCli } from './helpers/exec.js';

function parseIdLines(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

describe.sequential('ctx package load-mode index parity', () => {
  it('matches full-mode ids for the same task', async () => {
    const cwd = process.cwd();
    const task = 'index mode retrieval parity validation for sdk and cli behavior';

    await runCadCli(['ctx', 'cache', 'warm', '--index', '--project-root', cwd, '--json'], {
      cwd,
      timeoutMs: 60_000
    });

    const full = await runCadCli(
      ['ctx', 'package', '--task', task, '--format', 'ids', '--project-root', cwd],
      { cwd, timeoutMs: 60_000 }
    );
    const index = await runCadCli(
      [
        'ctx',
        'package',
        '--task',
        task,
        '--format',
        'ids',
        '--load-mode',
        'index',
        '--project-root',
        cwd
      ],
      { cwd, timeoutMs: 60_000 }
    );

    expect(parseIdLines(index.stdout)).toEqual(parseIdLines(full.stdout));
  }, 45_000);
});
