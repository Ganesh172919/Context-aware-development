import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

const execFileAsync = promisify(execFile);

type TraceabilitySummary = {
  combined_coverage: number;
  theory: { total: number };
  metrics: { total: number };
};

async function runTraceabilitySummary(): Promise<TraceabilitySummary> {
  const { stdout } = await execFileAsync(
    'node',
    ['scripts/docs/check-traceability-coverage.mjs', '--json', '--threshold', '0.95'],
    {
      cwd: process.cwd(),
      maxBuffer: 10 * 1024 * 1024
    }
  );

  return JSON.parse(stdout) as TraceabilitySummary;
}

describe('traceability coverage', () => {
  it('meets the configured minimum coverage target', async () => {
    const summary = await runTraceabilitySummary();

    expect(summary.theory.total).toBeGreaterThan(0);
    expect(summary.metrics.total).toBeGreaterThan(0);
    expect(summary.combined_coverage).toBeGreaterThanOrEqual(0.95);
  });
});
