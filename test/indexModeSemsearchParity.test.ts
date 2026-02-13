import { describe, expect, it } from 'vitest';
import { runCadCli } from './helpers/exec.js';

type SemsearchResult = {
  unit: { id: string };
  score: number;
};

type SemsearchRankResult = {
  id: string;
  score: number;
  summary: string;
  meta: {
    type: string;
    scope_level: string;
    validity_state: string;
    file: string;
  };
};

describe.sequential('ctx semsearch load-mode index parity', () => {
  it(
    'keeps index-mode ranking stable across rank-only and --materialize outputs',
    async () => {
    const cwd = process.cwd();
    const query = 'goal alignment reliability retrieval diagnostics';

    await runCadCli(
      [
        'ctx',
        'cache',
        'warm',
        '--index',
        '--embeddings',
        '--dims',
        '512',
        '--project-root',
        cwd,
        '--json'
      ],
      { cwd, timeoutMs: 60_000 }
    );

    const rankOnly = await runCadCli(
      [
        'ctx',
        'semsearch',
        query,
        '--limit',
        '10',
        '--dims',
        '512',
        '--load-mode',
        'index',
        '--project-root',
        cwd,
        '--json'
      ],
      { cwd, timeoutMs: 60_000 }
    );
    const index = await runCadCli(
      [
        'ctx',
        'semsearch',
        query,
        '--limit',
        '10',
      '--dims',
      '512',
      '--load-mode',
      'index',
      '--materialize',
      '--project-root',
      cwd,
      '--json'
      ],
      { cwd, timeoutMs: 60_000 }
    );

    const rankOnlyParsed = JSON.parse(rankOnly.stdout) as SemsearchRankResult[];
    const indexParsed = JSON.parse(index.stdout) as SemsearchResult[];

    expect(indexParsed.length).toBe(rankOnlyParsed.length);
    expect(indexParsed.map((item) => item.unit.id)).toEqual(rankOnlyParsed.map((item) => item.id));
    for (let i = 0; i < rankOnlyParsed.length; i += 1) {
      expect(indexParsed[i]?.score ?? 0).toBeCloseTo(rankOnlyParsed[i]?.score ?? 0, 10);
    }
    },
    20_000
  );

  it(
    'returns rank-only metadata by default in index mode',
    async () => {
    const cwd = process.cwd();
    const query = 'goal alignment reliability retrieval diagnostics';

    await runCadCli(
      [
        'ctx',
        'cache',
        'warm',
        '--index',
        '--embeddings',
        '--dims',
        '512',
        '--project-root',
        cwd,
        '--json'
      ],
      { cwd, timeoutMs: 60_000 }
    );

    const indexRankOnly = await runCadCli(
      [
        'ctx',
        'semsearch',
        query,
        '--limit',
        '10',
        '--dims',
        '512',
        '--load-mode',
        'index',
        '--project-root',
        cwd,
        '--json'
      ],
      { cwd, timeoutMs: 60_000 }
    );

    const parsed = JSON.parse(indexRankOnly.stdout) as SemsearchRankResult[];
    expect(parsed.length).toBeGreaterThan(0);
    expect(parsed[0]).toMatchObject({
      id: expect.stringMatching(/^CTX-\d{3,}$/),
      summary: expect.any(String),
      meta: {
        type: expect.any(String),
        scope_level: expect.any(String),
        validity_state: expect.any(String),
        file: expect.any(String)
      }
    });
    expect(parsed[0]).not.toHaveProperty('unit');
    },
    20_000
  );
});
