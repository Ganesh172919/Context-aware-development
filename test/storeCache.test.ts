/**
 * Tests for store snapshot caching (`src/runtime/storeCache.ts`).
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadStoreSnapshot } from '../src/runtime/storeCache.js';

const tempDirs: string[] = [];

async function makeFixtureProject(): Promise<string> {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-store-cache-'));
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

describe('store cache', () => {
  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('hits cache when fingerprints are unchanged and invalidates on file changes', async () => {
    const projectRoot = await makeFixtureProject();

    const first = await loadStoreSnapshot({
      projectRoot,
      cachePath: '.cad/cache/store-snapshot.json',
      forceRefresh: true
    });
    expect(first.cacheHit).toBe(false);
    expect(first.snapshot.payload.context_units.length).toBeGreaterThan(0);

    const second = await loadStoreSnapshot({
      projectRoot,
      cachePath: '.cad/cache/store-snapshot.json'
    });
    expect(second.cacheHit).toBe(true);

    const ctxFile = path.join(projectRoot, 'Context', 'units', 'CTX-001.md');
    await fs.appendFile(ctxFile, '\n', 'utf8');

    const third = await loadStoreSnapshot({
      projectRoot,
      cachePath: '.cad/cache/store-snapshot.json'
    });
    expect(third.cacheHit).toBe(false);
  }, 20_000);

  it('falls back to fresh parsing when cache artifact is corrupted', async () => {
    const projectRoot = await makeFixtureProject();
    const cachePath = path.join(projectRoot, '.cad', 'cache', 'store-snapshot.json');

    await loadStoreSnapshot({
      projectRoot,
      cachePath: '.cad/cache/store-snapshot.json',
      forceRefresh: true
    });

    await fs.writeFile(cachePath, '{not-json', 'utf8');
    const result = await loadStoreSnapshot({
      projectRoot,
      cachePath: '.cad/cache/store-snapshot.json'
    });
    expect(result.cacheHit).toBe(false);
    expect(result.snapshot.payload.goals.length).toBeGreaterThan(0);
  }, 15_000);
});
