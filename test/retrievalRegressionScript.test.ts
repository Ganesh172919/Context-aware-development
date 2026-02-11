/**
 * Tests for the retrieval regression script (`scripts/check-retrieval-regression.mjs`).
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runNode, runNodeExpectFailure } from './helpers/exec.js';

function buildReport(value: number) {
  return {
    generated_at: '2026-02-09T00:00:00.000Z',
    mode: 'both',
    top_k: 10,
    suite: { version: 1, case_count: 1, metadata: { name: 'test' } },
    package: {
      top_k: 10,
      macro: { precision_at_k: value, recall_at_k: value, mrr_at_k: value },
      per_tag_macro: {
        release: {
          precision_at_k: value,
          recall_at_k: value,
          mrr_at_k: value,
          case_count: 1
        }
      },
      cases: []
    },
    semsearch: {
      top_k: 10,
      macro: { precision_at_k: value, recall_at_k: value, mrr_at_k: value },
      per_tag_macro: {
        release: {
          precision_at_k: value,
          recall_at_k: value,
          mrr_at_k: value,
          case_count: 1
        }
      },
      cases: []
    }
  };
}

async function runRegression(args: string[]) {
  return runNode(['scripts/check-retrieval-regression.mjs', ...args], { timeoutMs: 30_000 });
}

describe('check-retrieval-regression script', () => {
  it('passes when report metrics are equal to baseline', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-regression-pass-'));
    const baselinePath = path.join(tmpRoot, 'baseline.json');
    const reportPath = path.join(tmpRoot, 'report.json');
    await fs.writeFile(baselinePath, JSON.stringify(buildReport(0.75), null, 2), 'utf8');
    await fs.writeFile(reportPath, JSON.stringify(buildReport(0.75), null, 2), 'utf8');

    await expect(
      runRegression(['--baseline', baselinePath, '--report', reportPath, '--max-drop', '0.03'])
    ).resolves.toBeTruthy();
  }, 15_000);

  it('fails when report metrics regress beyond threshold', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-regression-fail-'));
    const baselinePath = path.join(tmpRoot, 'baseline.json');
    const reportPath = path.join(tmpRoot, 'report.json');
    await fs.writeFile(baselinePath, JSON.stringify(buildReport(0.8), null, 2), 'utf8');
    await fs.writeFile(reportPath, JSON.stringify(buildReport(0.6), null, 2), 'utf8');

    await expect(
      runRegression(['--baseline', baselinePath, '--report', reportPath, '--max-drop', '0.03'])
    ).rejects.toBeTruthy();
  }, 15_000);

  it('passes when package recall meets required threshold', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-regression-threshold-pass-'));
    const baselinePath = path.join(tmpRoot, 'baseline.json');
    const reportPath = path.join(tmpRoot, 'report.json');
    await fs.writeFile(baselinePath, JSON.stringify(buildReport(0.8), null, 2), 'utf8');
    await fs.writeFile(reportPath, JSON.stringify(buildReport(0.82), null, 2), 'utf8');

    await expect(
      runRegression([
        '--baseline',
        baselinePath,
        '--report',
        reportPath,
        '--max-drop',
        '0.03',
        '--min-package-recall',
        '0.8'
      ])
    ).resolves.toBeTruthy();
  }, 15_000);

  it('fails when package recall is below required threshold', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-regression-threshold-fail-'));
    const baselinePath = path.join(tmpRoot, 'baseline.json');
    const reportPath = path.join(tmpRoot, 'report.json');
    await fs.writeFile(baselinePath, JSON.stringify(buildReport(0.8), null, 2), 'utf8');
    await fs.writeFile(reportPath, JSON.stringify(buildReport(0.79), null, 2), 'utf8');

    await expect(
      runRegression([
        '--baseline',
        baselinePath,
        '--report',
        reportPath,
        '--max-drop',
        '0.03',
        '--min-package-recall',
        '0.8'
      ])
    ).rejects.toBeTruthy();
  }, 15_000);

  it('fails when per-tag metrics regress and tag checks are enabled', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-regression-tag-fail-'));
    const baselinePath = path.join(tmpRoot, 'baseline.json');
    const reportPath = path.join(tmpRoot, 'report.json');
    const baseline = buildReport(0.9);
    const report = buildReport(0.9);
    report.package.per_tag_macro.release.recall_at_k = 0.7;
    await fs.writeFile(baselinePath, JSON.stringify(baseline, null, 2), 'utf8');
    await fs.writeFile(reportPath, JSON.stringify(report, null, 2), 'utf8');

    const failure = await runNodeExpectFailure(
      [
        'scripts/check-retrieval-regression.mjs',
        '--baseline',
        baselinePath,
        '--report',
        reportPath,
        '--max-drop',
        '0.03',
        '--enforce-tag-macro'
      ],
      { timeoutMs: 30_000 }
    );
    expect(failure.stderr).toContain('package.release.recall_at_k regressed');
  }, 15_000);
});
