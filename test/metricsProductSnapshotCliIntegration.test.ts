/**
 * Integration tests for product metrics snapshot output from `cad metrics`.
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

describe.sequential('metrics product snapshot', () => {
  afterEach(async () => {
    while (tempDirs.length > 0) {
      const next = tempDirs.pop();
      if (!next) continue;
      await fs.rm(next, { recursive: true, force: true });
    }
  });

  it('writes deterministic product-metrics artifacts with no source text payloads', async () => {
    const root = await createTempRoot('cad-product-metrics-');
    const snapshotDir = path.join(root, 'snapshots');

    await runCadCli(['init', '--project-root', root], { timeoutMs: 40_000 });

    const first = await runCadCli(
      [
        'metrics',
        '--project-root',
        root,
        '--json',
        '--product-snapshot',
        snapshotDir,
        '--load-mode',
        'full'
      ],
      { timeoutMs: 40_000 }
    );
    const firstParsed = JSON.parse(first.stdout) as {
      product_metrics: {
        schema: string;
        schema_version: number;
        activation: { activated: boolean };
        quality: { duplicate_cluster_rate: number };
      };
    };

    expect(firstParsed.product_metrics.schema).toBe('cad.product_metrics_snapshot');
    expect(firstParsed.product_metrics.schema_version).toBe(1);
    expect(firstParsed.product_metrics.activation.activated).toBe(false);
    expect(firstParsed.product_metrics.quality.duplicate_cluster_rate).toBeGreaterThanOrEqual(0);

    const snapshotPath = path.join(snapshotDir, 'product-metrics.v1.json');
    const firstRaw = await fs.readFile(snapshotPath, 'utf8');
    expect(firstRaw).not.toContain('statement');
    expect(firstRaw).not.toContain('seed_context');

    await runCadCli(
      [
        'metrics',
        '--project-root',
        root,
        '--json',
        '--product-snapshot',
        snapshotDir,
        '--load-mode',
        'full'
      ],
      { timeoutMs: 40_000 }
    );
    const secondRaw = await fs.readFile(snapshotPath, 'utf8');
    expect(secondRaw).toBe(firstRaw);
  }, 20_000);
});
