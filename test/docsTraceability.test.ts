/**
 * Tests for traceability matrix generation and invariants.
 */
import process from 'node:process';
import { describe, expect, it } from 'vitest';
import { runNode } from './helpers/exec.js';

type TraceabilitySummary = {
  combined_coverage: number;
  theory: { total: number };
  metrics: { total: number };
};

async function runTraceabilitySummary(): Promise<TraceabilitySummary> {
  const { stdout } = await runNode(
    ['scripts/docs/check-traceability-coverage.mjs', '--json', '--threshold', '0.95'],
    {
      maxBuffer: 10 * 1024 * 1024,
      timeoutMs: 30_000
    }
  );

  return JSON.parse(stdout) as TraceabilitySummary;
}

const describeDocs = process.env.CAD_SKIP_DOCS_TESTS === '1' ? describe.skip : describe;

describeDocs('traceability coverage', () => {
  it('meets the configured minimum coverage target', async () => {
    const summary = await runTraceabilitySummary();

    expect(summary.theory.total).toBeGreaterThan(0);
    expect(summary.metrics.total).toBeGreaterThan(0);
    expect(summary.combined_coverage).toBeGreaterThanOrEqual(0.95);
  }, 30_000);
});
