import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ContextStore } from '../src/context-engine/contextStore.js';
import { runCadCli, runNodeExpectFailure } from './helpers/exec.js';

const tempDirs: string[] = [];

async function makeTempRoot(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-ctx-review-'));
  tempDirs.push(root);
  return root;
}

async function runCadCliExpectFailure(args: string[]): Promise<{ stdout: string; stderr: string }> {
  const cwd = process.cwd();
  const distCli = path.resolve(cwd, 'dist', 'cli.js');
  try {
    await fs.access(distCli);
    return runNodeExpectFailure([distCli, ...args], { cwd, timeoutMs: 60_000 });
  } catch {
    const tsxCli = path.resolve(cwd, 'node_modules', 'tsx', 'dist', 'cli.mjs');
    return runNodeExpectFailure([tsxCli, 'src/cli.ts', ...args], { cwd, timeoutMs: 60_000 });
  }
}

function parseOverdueCount(stdout: string): number {
  const parsed = JSON.parse(stdout) as {
    context?: { overdue_reviews?: { count?: number } };
  };
  return parsed.context?.overdue_reviews?.count ?? 0;
}

describe.sequential('cad ctx review integration', () => {
  afterEach(async () => {
    while (tempDirs.length > 0) {
      const next = tempDirs.pop();
      if (!next) continue;
      await fs.rm(next, { recursive: true, force: true });
    }
  });

  it('marks review metadata, updates overdue metrics, and honors --no-index', async () => {
    const root = await makeTempRoot();
    await runCadCli(['--project-root', root, 'init'], { timeoutMs: 60_000 });

    const store = new ContextStore({ rootDir: path.join(root, 'Context') });
    const unit = await store.get('CTX-001');
    if (!unit) throw new Error('Expected init scaffold to include CTX-001');
    const { __meta: _meta, ...core } = unit;
    await store.update('CTX-001', {
      ...core,
      validity: {
        ...core.validity,
        reviewed: '2025-01-01',
        review_interval_days: 30
      },
      last_reviewed: '2025-01-01'
    });

    const metricsBefore = await runCadCli(
      ['--project-root', root, 'metrics', '--today', '2026-02-12', '--json'],
      { timeoutMs: 60_000 }
    );
    const overdueBefore = parseOverdueCount(metricsBefore.stdout);
    expect(overdueBefore).toBeGreaterThan(0);

    const indexPath = path.join(root, 'Context', 'index.md');
    const indexBefore = await fs.readFile(indexPath, 'utf8');

    const noIndexMark = await runCadCli(
      [
        '--project-root',
        root,
        'ctx',
        'review',
        'mark',
        'CTX-001',
        '--today',
        '2026-02-12',
        '--no-index',
        '--json'
      ],
      { timeoutMs: 60_000 }
    );
    const noIndexPayload = JSON.parse(noIndexMark.stdout) as {
      updated_count: number;
      dry_run: boolean;
    };
    expect(noIndexPayload.updated_count).toBe(1);
    expect(noIndexPayload.dry_run).toBe(false);

    const metricsAfter = await runCadCli(
      ['--project-root', root, 'metrics', '--today', '2026-02-12', '--json'],
      { timeoutMs: 60_000 }
    );
    const overdueAfter = parseOverdueCount(metricsAfter.stdout);
    expect(overdueAfter).toBeLessThan(overdueBefore);

    const indexAfterNoIndex = await fs.readFile(indexPath, 'utf8');
    expect(indexAfterNoIndex).toBe(indexBefore);

    await runCadCli(
      [
        '--project-root',
        root,
        'ctx',
        'review',
        'mark',
        'CTX-001',
        '--today',
        '2026-02-14',
        '--json'
      ],
      { timeoutMs: 60_000 }
    );
    const indexAfterWithIndex = await fs.readFile(indexPath, 'utf8');
    expect(indexAfterWithIndex).not.toBe(indexBefore);
    expect(indexAfterWithIndex).toContain('2026-02-14');
  }, 90_000);

  it('fails mark preflight atomically when any id is missing', async () => {
    const root = await makeTempRoot();
    await runCadCli(['--project-root', root, 'init'], { timeoutMs: 60_000 });

    const store = new ContextStore({ rootDir: path.join(root, 'Context') });
    const unit = await store.get('CTX-001');
    if (!unit) throw new Error('Expected init scaffold to include CTX-001');
    const unitRawBefore = await fs.readFile(unit.__meta.file, 'utf8');

    const failed = await runCadCliExpectFailure([
      '--project-root',
      root,
      'ctx',
      'review',
      'mark',
      'CTX-001',
      'CTX-999',
      '--today',
      '2026-02-12'
    ]);
    expect(failed.stderr).toContain('Context ids not found');

    const unitRawAfter = await fs.readFile(unit.__meta.file, 'utf8');
    expect(unitRawAfter).toBe(unitRawBefore);
  }, 60_000);
});
