/**
 * Tests for `scripts/ops/check-scale-regression.mjs`.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runNode, runNodeExpectFailure } from './helpers/exec.js';

function makeScaleReport(options: { latencyP95: number; rssP95: number }) {
  return {
    generated_at: '2026-02-11T00:00:00.000Z',
    sizes: [1000, 5000],
    iterations: 8,
    warmup: 2,
    scenarios: [
      {
        units: 1000,
        operations: {
          ctx_package_hybrid_v2: {
            latency_ms: { p95_ms: options.latencyP95 },
            rss_mb: { p95_mb: options.rssP95 }
          },
          store_snapshot_refresh: {
            latency_ms: { p95_ms: options.latencyP95 * 2 },
            rss_mb: { p95_mb: options.rssP95 }
          }
        }
      },
      {
        units: 5000,
        operations: {
          ctx_package_hybrid_v2: {
            latency_ms: { p95_ms: options.latencyP95 * 2 },
            rss_mb: { p95_mb: options.rssP95 * 1.2 }
          }
        }
      }
    ]
  };
}

describe('check-scale-regression script', () => {
  it('passes when report stays within configured multipliers', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-scale-regression-pass-'));
    const baselinePath = path.join(tmpRoot, 'baseline.json');
    const reportPath = path.join(tmpRoot, 'report.json');
    await fs.writeFile(
      baselinePath,
      JSON.stringify(makeScaleReport({ latencyP95: 100, rssP95: 200 }), null, 2),
      'utf8'
    );
    await fs.writeFile(
      reportPath,
      JSON.stringify(makeScaleReport({ latencyP95: 130, rssP95: 230 }), null, 2),
      'utf8'
    );

    await expect(
      runNode(
        [
          'scripts/ops/check-scale-regression.mjs',
          '--baseline',
          baselinePath,
          '--report',
          reportPath,
          '--latency-multiplier',
          '1.5',
          '--rss-multiplier',
          '1.3'
        ],
        { timeoutMs: 30_000 }
      )
    ).resolves.toBeTruthy();
  }, 15_000);

  it('fails when report breaches multiplier thresholds', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-scale-regression-fail-'));
    const baselinePath = path.join(tmpRoot, 'baseline.json');
    const reportPath = path.join(tmpRoot, 'report.json');
    await fs.writeFile(
      baselinePath,
      JSON.stringify(makeScaleReport({ latencyP95: 100, rssP95: 200 }), null, 2),
      'utf8'
    );
    await fs.writeFile(
      reportPath,
      JSON.stringify(makeScaleReport({ latencyP95: 180, rssP95: 290 }), null, 2),
      'utf8'
    );

    const failure = await runNodeExpectFailure(
      [
        'scripts/ops/check-scale-regression.mjs',
        '--baseline',
        baselinePath,
        '--report',
        reportPath,
        '--latency-multiplier',
        '1.5',
        '--rss-multiplier',
        '1.3'
      ],
      { timeoutMs: 30_000 }
    );
    expect(failure.stdout).toContain('Scale regression: FAIL');
  }, 15_000);
});
