import { describe, expect, it } from 'vitest';
import { runCadCli } from './helpers/exec.js';

type SemsearchResult = {
  unit: { id: string };
  score: number;
};

describe.sequential('ctx semsearch load-mode index parity', () => {
  it('matches full-mode top-k ids and scores', async () => {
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

    const full = await runCadCli(
      [
        'ctx',
        'semsearch',
        query,
        '--limit',
        '10',
        '--dims',
        '512',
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
        '--project-root',
        cwd,
        '--json'
      ],
      { cwd, timeoutMs: 60_000 }
    );

    const fullParsed = JSON.parse(full.stdout) as SemsearchResult[];
    const indexParsed = JSON.parse(index.stdout) as SemsearchResult[];

    expect(indexParsed.map((item) => item.unit.id)).toEqual(fullParsed.map((item) => item.unit.id));
    for (let i = 0; i < fullParsed.length; i += 1) {
      expect(indexParsed[i]?.score ?? 0).toBeCloseTo(fullParsed[i]?.score ?? 0, 10);
    }
  });
});

