import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runCadCli } from './helpers/exec.js';

const tempDirs: string[] = [];

async function makeTempRoot(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-ctx-value-'));
  tempDirs.push(root);
  return root;
}

describe.sequential('cad ctx score/portfolio integration', () => {
  afterEach(async () => {
    while (tempDirs.length > 0) {
      const next = tempDirs.pop();
      if (!next) continue;
      await fs.rm(next, { recursive: true, force: true });
    }
  });

  it('computes deterministic score and portfolio JSON reports', async () => {
    const root = await makeTempRoot();
    await runCadCli(['--project-root', root, 'init'], { timeoutMs: 60_000 });

    const feedbackDir = path.join(root, '.cad', 'feedback');
    await fs.mkdir(feedbackDir, { recursive: true });
    await fs.writeFile(
      path.join(feedbackDir, 'events.jsonl'),
      `${JSON.stringify({
        id: 'FDB-AAAABBBB',
        recorded_at: '2026-02-12T10:00:00.000Z',
        task: 'value score integration fixture',
        accepted_ids: ['CTX-001'],
        rejected_ids: [],
        strategy: 'hybrid-v2'
      })}\n`,
      'utf8'
    );

    const score = await runCadCli(
      [
        '--project-root',
        root,
        'ctx',
        'score',
        '--today',
        '2026-02-12',
        '--limit',
        '5',
        '--json'
      ],
      { timeoutMs: 60_000 }
    );
    const scoreJson = JSON.parse(score.stdout) as {
      scored_total: number;
      scored_units: Array<{ id: string; value_score: number }>;
    };
    expect(scoreJson.scored_total).toBeGreaterThan(0);
    expect(scoreJson.scored_units.length).toBeGreaterThan(0);
    expect(scoreJson.scored_units[0]?.id).toBe('CTX-001');
    expect(typeof scoreJson.scored_units[0]?.value_score).toBe('number');

    const portfolio = await runCadCli(
      ['--project-root', root, 'ctx', 'portfolio', '--today', '2026-02-12', '--top', '5', '--json'],
      { timeoutMs: 60_000 }
    );
    const portfolioJson = JSON.parse(portfolio.stdout) as {
      summary: { total_units: number };
      top_value_units: Array<{ id: string }>;
      duplicate_clusters: Array<{ ids: string[] }>;
    };
    expect(portfolioJson.summary.total_units).toBeGreaterThan(0);
    expect(portfolioJson.top_value_units[0]?.id).toBe('CTX-001');
    expect(Array.isArray(portfolioJson.duplicate_clusters)).toBe(true);
  });
});
