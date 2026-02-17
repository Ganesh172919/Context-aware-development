import { describe, expect, it } from 'vitest';
import { ContextProvider } from '../src/cad-sdk/contextProvider.js';
import { runCadCli } from './helpers/exec.js';

function parseIds(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

describe.sequential('SDK CLI parity', () => {
  it('returns identical package ids between ContextProvider and cad ctx package', async () => {
    const cwd = process.cwd();
    const task = 'sdk cli parity fixture task for retrieval package ids';

    const provider = new ContextProvider({ projectRoot: cwd });
    const sdkIds = parseIds(await provider.buildPackageText({ task, format: 'ids' }));

    const cli = await runCadCli(
      ['ctx', 'package', '--task', task, '--format', 'ids', '--project-root', cwd],
      { cwd, timeoutMs: 60_000 }
    );
    const cliIds = parseIds(cli.stdout);

    expect(sdkIds).toEqual(cliIds);
  }, 30_000);
});
