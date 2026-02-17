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

const SEMSEARCH_QUERY = 'goal alignment reliability retrieval diagnostics';

async function warmIndexSemsearchCache(cwd: string): Promise<void> {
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
}

async function runIndexSemsearchWithRetry(
  cwd: string,
  query: string,
  extraArgs: string[] = []
): Promise<{ stdout: string; stderr: string }> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (attempt > 0) {
      await warmIndexSemsearchCache(cwd);
    }
    try {
      return await runCadCli(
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
          ...extraArgs,
          '--project-root',
          cwd,
          '--json'
        ],
        { cwd, timeoutMs: 60_000 }
      );
    } catch (error) {
      const failure = error as { stderr?: string; message?: string };
      const combined = `${failure.stderr ?? ''}\n${failure.message ?? ''}`;
      if (!combined.includes('Context index cache miss')) {
        throw error;
      }
      lastError = error;
    }
  }
  throw lastError;
}

describe.sequential('ctx semsearch load-mode index parity', () => {
  it('keeps index-mode ranking stable across rank-only and --materialize outputs', async () => {
    const cwd = process.cwd();
    await warmIndexSemsearchCache(cwd);

    const rankOnly = await runIndexSemsearchWithRetry(cwd, SEMSEARCH_QUERY);
    const index = await runIndexSemsearchWithRetry(cwd, SEMSEARCH_QUERY, ['--materialize']);

    const rankOnlyParsed = JSON.parse(rankOnly.stdout) as SemsearchRankResult[];
    const indexParsed = JSON.parse(index.stdout) as SemsearchResult[];

    expect(indexParsed.length).toBe(rankOnlyParsed.length);
    expect(indexParsed.map((item) => item.unit.id)).toEqual(rankOnlyParsed.map((item) => item.id));
    for (let i = 0; i < rankOnlyParsed.length; i += 1) {
      expect(indexParsed[i]?.score ?? 0).toBeCloseTo(rankOnlyParsed[i]?.score ?? 0, 10);
    }
  }, 20_000);

  it('returns rank-only metadata by default in index mode', async () => {
    const cwd = process.cwd();
    await warmIndexSemsearchCache(cwd);

    const indexRankOnly = await runIndexSemsearchWithRetry(cwd, SEMSEARCH_QUERY);
    const parsed = JSON.parse(indexRankOnly.stdout) as SemsearchRankResult[];
    expect(parsed.length).toBeGreaterThan(0);
    const first = parsed[0];
    expect(first).toBeDefined();
    expect(first.id).toMatch(/^CTX-\d{3,}$/);
    expect(typeof first.summary).toBe('string');
    expect(first.meta).toBeDefined();
    expect(typeof first.meta.type).toBe('string');
    expect(typeof first.meta.scope_level).toBe('string');
    expect(typeof first.meta.validity_state).toBe('string');
    expect(typeof first.meta.file).toBe('string');
    expect(first).not.toHaveProperty('unit');
  }, 20_000);
});
