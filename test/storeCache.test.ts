/**
 * Tests for store snapshot caching (`src/runtime/storeCache.ts`).
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadStoreSnapshot } from '../src/runtime/storeCache.js';
import * as contextIo from '../src/context-engine/io.js';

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

  it('incrementally reparses only changed context files', async () => {
    const projectRoot = await makeFixtureProject();
    const first = await loadStoreSnapshot({
      projectRoot,
      cachePath: '.cad/cache/store-snapshot.json',
      forceRefresh: true
    });

    const contextFiles = first.snapshot.fingerprints
      .filter((entry) => entry.path.startsWith('Context/') && entry.path.toLowerCase().endsWith('.md'))
      .map((entry) => path.resolve(projectRoot, ...entry.path.split('/')));
    expect(contextFiles.length).toBeGreaterThanOrEqual(2);
    const changedFile = contextFiles[0];
    expect(changedFile).toBeTruthy();
    if (!changedFile) return;

    const spy = vi.spyOn(contextIo, 'parseContextUnitsFromFile');
    await fs.appendFile(changedFile, '\n', 'utf8');
    const refreshed = await loadStoreSnapshot({
      projectRoot,
      cachePath: '.cad/cache/store-snapshot.json'
    });
    expect(refreshed.cacheHit).toBe(false);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(path.resolve(spy.mock.calls[0]?.[0] ?? '')).toBe(path.resolve(changedFile));
    spy.mockRestore();
  }, 20_000);

  it('removes context units when a tracked context file is deleted', async () => {
    const projectRoot = await makeFixtureProject();
    const first = await loadStoreSnapshot({
      projectRoot,
      cachePath: '.cad/cache/store-snapshot.json',
      forceRefresh: true
    });
    const fileToDelete = first.snapshot.payload.context_units[0]?.__meta.file;
    expect(fileToDelete).toBeTruthy();
    if (!fileToDelete) return;
    const removedIds = first.snapshot.payload.context_units
      .filter((unit) => path.resolve(unit.__meta.file) === path.resolve(fileToDelete))
      .map((unit) => unit.id);
    expect(removedIds.length).toBeGreaterThan(0);

    await fs.rm(fileToDelete);

    const second = await loadStoreSnapshot({
      projectRoot,
      cachePath: '.cad/cache/store-snapshot.json'
    });
    const remaining = new Set(second.snapshot.payload.context_units.map((unit) => unit.id));
    for (const removedId of removedIds) {
      expect(remaining.has(removedId)).toBe(false);
    }
  }, 20_000);

  it('fails deterministically when incremental refresh introduces duplicate context ids', async () => {
    const projectRoot = await makeFixtureProject();
    const first = await loadStoreSnapshot({
      projectRoot,
      cachePath: '.cad/cache/store-snapshot.json',
      forceRefresh: true
    });
    const contextFiles = first.snapshot.fingerprints
      .filter((entry) => entry.path.startsWith('Context/') && entry.path.toLowerCase().endsWith('.md'))
      .map((entry) => path.resolve(projectRoot, ...entry.path.split('/')));
    expect(contextFiles.length).toBeGreaterThanOrEqual(2);
    const sourceFile = contextFiles[0];
    const targetFile = contextFiles[1];
    expect(sourceFile).toBeTruthy();
    expect(targetFile).toBeTruthy();
    if (!sourceFile || !targetFile) return;

    const sourceRaw = await fs.readFile(sourceFile, 'utf8');
    const sourceMatch = sourceRaw.match(/^id:\s*(CTX-\d{3})/m);
    expect(sourceMatch?.[1]).toBeTruthy();
    if (!sourceMatch?.[1]) return;

    const targetRaw = await fs.readFile(targetFile, 'utf8');
    const modified = targetRaw.replace(/^id:\s*CTX-\d{3}/m, `id: ${sourceMatch[1]}`);
    await fs.writeFile(targetFile, modified, 'utf8');

    await expect(
      loadStoreSnapshot({
        projectRoot,
        cachePath: '.cad/cache/store-snapshot.json'
      })
    ).rejects.toThrow(/Duplicate context id/i);
  }, 20_000);
});
