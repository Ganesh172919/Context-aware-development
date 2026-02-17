/**
 * Integration tests for `cad support bundle`.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runCadCli } from './helpers/exec.js';

const tempDirs: string[] = [];

async function createTempRoot(prefix: string): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(root);
  return root;
}

describe.sequential('support bundle CLI', () => {
  afterEach(async () => {
    while (tempDirs.length > 0) {
      const next = tempDirs.pop();
      if (!next) continue;
      await fs.rm(next, { recursive: true, force: true });
    }
  });

  it('writes local anonymized diagnostics artifacts for support workflows', async () => {
    const root = await createTempRoot('cad-support-bundle-');
    const outDir = path.join(root, 'support-artifacts');

    await runCadCli(['init', '--project-root', root], { timeoutMs: 40_000 });
    const res = await runCadCli(
      ['support', 'bundle', '--project-root', root, '--out', outDir, '--json'],
      { timeoutMs: 40_000 }
    );
    const parsed = JSON.parse(res.stdout) as {
      ok: boolean;
      output_dir: string;
      artifacts: Array<{ path: string; size_bytes: number; sha256: string }>;
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.output_dir).toContain('support-artifacts');
    expect(parsed.artifacts.length).toBe(5);

    const expectedFiles = [
      'adoption-snapshot.v1.json',
      'product-metrics.v1.json',
      'support-logs-digest.v1.json',
      'support-config.v1.json',
      'support-bundle.v1.json'
    ];
    for (const name of expectedFiles) {
      await fs.access(path.join(outDir, name));
    }

    const productRaw = await fs.readFile(path.join(outDir, 'product-metrics.v1.json'), 'utf8');
    expect(productRaw).not.toContain('statement');
    expect(productRaw).not.toContain('seed_context');
  }, 60_000);
});
