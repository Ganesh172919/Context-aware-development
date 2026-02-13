import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runCadCli, runNode } from './helpers/exec.js';

describe.sequential('refresh-evidence quick mode', () => {
  it(
    'emits a verifiable manifest whose artifacts exist',
    async () => {
      const cwd = process.cwd();
      const manifestPath = path.join('.cad', 'test-evidence-manifest.quick.json');

      await runNode(['scripts/refresh-evidence.mjs', '--quick', '--out', manifestPath], {
        cwd,
        timeoutMs: 8 * 60_000
      });

      const manifestRaw = await fs.readFile(path.resolve(cwd, manifestPath), 'utf8');
      const manifest = JSON.parse(manifestRaw) as {
        artifacts: Array<{ path: string }>;
      };
      expect(Array.isArray(manifest.artifacts)).toBe(true);
      expect(manifest.artifacts.length).toBeGreaterThan(0);

      const verify = await runCadCli(
        ['ops', 'evidence', 'verify', '--manifest', manifestPath, '--json'],
        { cwd, timeoutMs: 60_000 }
      );
      const verified = JSON.parse(verify.stdout) as { ok: boolean; errors?: string[] };
      expect(verified.ok).toBe(true);
      expect(verified.errors ?? []).toEqual([]);

      for (const artifact of manifest.artifacts) {
        await fs.access(path.resolve(cwd, artifact.path));
      }

      const artifactPaths = new Set(manifest.artifacts.map((artifact) => artifact.path));
      expect(artifactPaths.has('docs/eval/latest/docs-frontmatter.json')).toBe(true);
      expect(artifactPaths.has('docs/eval/latest/goal-doctor.json')).toBe(true);
      expect(artifactPaths.has('docs/eval/latest/cognition-graph.json')).toBe(true);
      expect(artifactPaths.has('docs/eval/latest/cognition-graph.stats.json')).toBe(true);
      expect(artifactPaths.has('docs/eval/latest/feedback-calibration.json')).toBe(true);
      expect(artifactPaths.has('docs/eval/latest/task-plan.sample.json')).toBe(true);
      expect(artifactPaths.has('docs/eval/latest/adaptive-v2-ablation.json')).toBe(true);
      expect(artifactPaths.has('docs/eval/latest/baseline-dashboard.json')).toBe(true);
      expect(artifactPaths.has('docs/eval/latest/baseline-dashboard.md')).toBe(true);
    },
    10 * 60_000
  );
});
