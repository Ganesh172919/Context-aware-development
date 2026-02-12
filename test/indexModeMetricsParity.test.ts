import { describe, expect, it } from 'vitest';
import { runCadCli } from './helpers/exec.js';

type MetricsPayload = {
  cache?: {
    load_mode?: string;
    context_index_cache_hit?: boolean | null;
    store_snapshot_cache_hit?: boolean | null;
  };
  [key: string]: unknown;
};

describe.sequential('metrics load-mode index parity', () => {
  it('matches full-mode substantive summary fields', async () => {
    const cwd = process.cwd();

    await runCadCli(
      [
        'ctx',
        'cache',
        'warm',
        '--index',
        '--include-deprecated',
        '--project-root',
        cwd,
        '--json'
      ],
      { cwd, timeoutMs: 60_000 }
    );

    const full = await runCadCli(
      ['metrics', '--json', '--load-mode', 'full', '--project-root', cwd],
      { cwd, timeoutMs: 60_000 }
    );
    const index = await runCadCli(
      ['metrics', '--json', '--load-mode', 'index', '--project-root', cwd],
      { cwd, timeoutMs: 60_000 }
    );

    const fullParsed = JSON.parse(full.stdout) as MetricsPayload;
    const indexParsed = JSON.parse(index.stdout) as MetricsPayload;

    expect(indexParsed.cache?.load_mode).toBe('index');
    expect(indexParsed.cache?.context_index_cache_hit).toBe(true);
    expect(fullParsed.cache?.store_snapshot_cache_hit).not.toBeNull();

    const { cache: _fullCache, ...fullSubstantive } = fullParsed;
    const { cache: _indexCache, ...indexSubstantive } = indexParsed;
    expect(indexSubstantive).toEqual(fullSubstantive);
  });
});
