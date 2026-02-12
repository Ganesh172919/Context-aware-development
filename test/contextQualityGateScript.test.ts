import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runNode } from './helpers/exec.js';

describe('context quality gate script', () => {
  it('emits JSON payload and writes --out artifact', async () => {
    const cwd = process.cwd();
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-quality-gate-'));
    try {
      const outFile = path.join(tempDir, 'quality.json');
      const res = await runNode(
        [
          'scripts/ops/check-context-quality.mjs',
          '--json',
          '--max-overdue',
          '100000',
          '--max-goal-broken-links',
          '100000',
          '--max-duplicate-clusters',
          '100000',
          '--out',
          outFile
        ],
        { cwd, timeoutMs: 60_000 }
      );

      const parsed = JSON.parse(res.stdout) as {
        version: string;
        ok: boolean;
        thresholds: Record<string, number>;
        observed: Record<string, number | null>;
        violations: unknown[];
      };
      expect(parsed.version).toBe('context-quality-check.v1');
      expect(typeof parsed.ok).toBe('boolean');
      expect(parsed.thresholds.max_overdue).toBe(100000);
      expect(parsed.observed).toHaveProperty('overdue_reviews');
      expect(parsed.observed).toHaveProperty('goal_broken_links');
      expect(parsed.observed).toHaveProperty('duplicate_clusters');

      const written = JSON.parse(await fs.readFile(outFile, 'utf8')) as { version?: string };
      expect(written.version).toBe('context-quality-check.v1');
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  }, 90_000);
});
