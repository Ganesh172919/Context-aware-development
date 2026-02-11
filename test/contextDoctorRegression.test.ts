/**
 * Regression tests for context doctor findings and report stability.
 */
import { describe, expect, it } from 'vitest';
import { runContextDoctor } from '../src/context-engine/contextDoctor.js';

describe('context doctor baseline regression', () => {
  it('keeps repository findings at or below the baseline threshold', async () => {
    const thresholdRaw = process.env.CAD_DOCTOR_BASELINE_MAX ?? '2';
    const threshold = Number.parseInt(thresholdRaw, 10);
    if (!Number.isFinite(threshold) || threshold < 0) {
      throw new Error(`Invalid CAD_DOCTOR_BASELINE_MAX=${thresholdRaw}`);
    }

    const report = await runContextDoctor({ projectRoot: process.cwd() });
    expect(report.summary.total).toBeLessThanOrEqual(threshold);
  }, 20_000);
});
