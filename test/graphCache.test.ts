import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildCognitionState } from '../src/cognition/kernel.js';
import {
  clearGraphCachesForKey,
  gcGraphCaches,
  getGraphCacheStatus,
  loadGraphCache,
  warmGraphCache
} from '../src/runtime/graphCache.js';
import { loadStoreSnapshot } from '../src/runtime/storeCache.js';

const tempDirs: string[] = [];

async function makeFixtureProject(): Promise<string> {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-graph-cache-'));
  tempDirs.push(tmp);

  await fs.mkdir(path.join(tmp, 'agent-cognition-research'), { recursive: true });
  await fs.cp(path.resolve(process.cwd(), 'Context'), path.join(tmp, 'Context'), {
    recursive: true
  });
  await fs.cp(path.resolve(process.cwd(), 'Iterations'), path.join(tmp, 'Iterations'), {
    recursive: true
  });
  await fs.cp(
    path.resolve(process.cwd(), 'agent-cognition-research', 'registries'),
    path.join(tmp, 'agent-cognition-research', 'registries'),
    { recursive: true }
  );
  return tmp;
}

describe('graph cache', () => {
  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('warms, loads, and falls back on corruption', async () => {
    const projectRoot = await makeFixtureProject();
    const snapshotResult = await loadStoreSnapshot({
      projectRoot,
      cachePath: '.cad/cache/store-snapshot.json',
      forceRefresh: true
    });
    const state = buildCognitionState({
      snapshot: {
        fingerprint_key: snapshotResult.snapshot.fingerprint_key,
        payload: snapshotResult.snapshot.payload
      },
      options: {
        includeRuntimeInGraph: false,
        graphGeneratedAt: '2026-02-13T00:00:00.000Z'
      }
    });

    const warmed = await warmGraphCache({
      key: snapshotResult.snapshot.fingerprint_key,
      graph: state.graph,
      metrics: state.metrics,
      projectRoot
    });
    expect(warmed.key).toBe(snapshotResult.snapshot.fingerprint_key);

    const loaded = await loadGraphCache({
      key: snapshotResult.snapshot.fingerprint_key,
      projectRoot
    });
    expect(loaded.cacheHit).toBe(true);
    if (!loaded.cacheHit) return;
    expect(loaded.graph.nodes.length).toBe(state.graph.nodes.length);

    await fs.writeFile(warmed.cachePath, '{not-json', 'utf8');
    const corrupted = await loadGraphCache({
      key: snapshotResult.snapshot.fingerprint_key,
      projectRoot
    });
    expect(corrupted.cacheHit).toBe(false);
  }, 20_000);

  it('reports status and supports clear/gc lifecycle', async () => {
    const projectRoot = await makeFixtureProject();
    const snapshotResult = await loadStoreSnapshot({
      projectRoot,
      cachePath: '.cad/cache/store-snapshot.json',
      forceRefresh: true
    });
    const key = snapshotResult.snapshot.fingerprint_key;
    const state = buildCognitionState({
      snapshot: {
        fingerprint_key: key,
        payload: snapshotResult.snapshot.payload
      },
      options: { includeRuntimeInGraph: false }
    });
    const warmed = await warmGraphCache({
      key,
      graph: state.graph,
      metrics: state.metrics,
      projectRoot
    });
    expect(warmed.cachePath).toBeTruthy();

    const status = await getGraphCacheStatus({ key, projectRoot });
    expect(status.exists).toBe(true);

    const foreignPath = path.join(
      projectRoot,
      '.cad',
      'cache',
      'cognition',
      'cognition-graph.v1.foreign-key.json'
    );
    await fs.mkdir(path.dirname(foreignPath), { recursive: true });
    await fs.writeFile(foreignPath, '{}\n', 'utf8');

    const oldTime = new Date('2020-01-01T00:00:00.000Z');
    await fs.utimes(warmed.cachePath, oldTime, oldTime);

    const gc = await gcGraphCaches({
      key,
      keepDays: 14,
      nowMs: Date.now(),
      projectRoot
    });
    expect(gc.removed).toBeGreaterThanOrEqual(1);

    const removed = await clearGraphCachesForKey({ key, projectRoot });
    expect(Array.isArray(removed)).toBe(true);
  }, 20_000);
});
