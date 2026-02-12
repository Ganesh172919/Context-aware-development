/**
 * Tests for store snapshot caching (`src/runtime/storeCache.ts`).
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadStoreSnapshot } from '../src/runtime/storeCache.js';
import * as contextIo from '../src/context-engine/io.js';

const tempDirs: string[] = [];
const execFileAsync = promisify(execFile);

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

async function runGit(cwd: string, args: string[]): Promise<string> {
  const res = await execFileAsync('git', args, { cwd, maxBuffer: 8 * 1024 * 1024 });
  return String(res.stdout ?? '');
}

async function initGitRepo(repoRoot: string): Promise<void> {
  await runGit(repoRoot, ['init']);
  await runGit(repoRoot, ['config', 'user.email', 'cad-test@example.com']);
  await runGit(repoRoot, ['config', 'user.name', 'cad-test']);
  await runGit(repoRoot, ['add', '-A']);
  await runGit(repoRoot, ['commit', '-m', 'init']);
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
    expect(first.snapshot.fingerprint_strategy).toBe('stat');
    expect(first.snapshot.fingerprint_key).toMatch(/^[0-9a-f]{64}$/);

    const second = await loadStoreSnapshot({
      projectRoot,
      cachePath: '.cad/cache/store-snapshot.json'
    });
    expect(second.cacheHit).toBe(true);
    expect(second.snapshot.fingerprint_key).toBe(first.snapshot.fingerprint_key);

    const unitForEdit =
      first.snapshot.payload.context_units.find((unit) =>
        unit.__meta.file.replaceAll('\\', '/').includes('Context/units/')
      ) ?? first.snapshot.payload.context_units[0];
    const ctxFile = unitForEdit?.__meta.file;
    expect(ctxFile).toBeTruthy();
    if (!ctxFile) return;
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
      .filter(
        (entry) => entry.path.startsWith('Context/') && entry.path.toLowerCase().endsWith('.md')
      )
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
      .filter(
        (entry) => entry.path.startsWith('Context/') && entry.path.toLowerCase().endsWith('.md')
      )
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

  it('incrementally refreshes when a clean git-tree snapshot transitions to dirty stat fingerprints', async () => {
    const projectRoot = await makeFixtureProject();
    try {
      await initGitRepo(projectRoot);
    } catch {
      // If git is unavailable in the environment, treat this as a non-fatal skip.
      return;
    }

    const first = await loadStoreSnapshot({
      projectRoot,
      cachePath: '.cad/cache/store-snapshot.json',
      forceRefresh: true
    });
    expect(first.snapshot.fingerprint_strategy).toBe('git-tree');
    expect(typeof first.snapshot.git_head).toBe('string');

    const changedFile = path.join(projectRoot, 'Context', 'units', 'CTX-007.md');
    const spy = vi.spyOn(contextIo, 'parseContextUnitsFromFile');
    await fs.appendFile(changedFile, '\n', 'utf8');
    const second = await loadStoreSnapshot({
      projectRoot,
      cachePath: '.cad/cache/store-snapshot.json'
    });
    expect(second.snapshot.fingerprint_strategy).toBe('stat');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(path.resolve(spy.mock.calls[0]?.[0] ?? '')).toBe(path.resolve(changedFile));
    spy.mockRestore();
  }, 30_000);

  it('incrementally refreshes when git-tree snapshot head changes clean→clean', async () => {
    const projectRoot = await makeFixtureProject();
    try {
      await initGitRepo(projectRoot);
    } catch {
      // If git is unavailable in the environment, treat this as a non-fatal skip.
      return;
    }

    const first = await loadStoreSnapshot({
      projectRoot,
      cachePath: '.cad/cache/store-snapshot.json',
      forceRefresh: true
    });
    expect(first.snapshot.fingerprint_strategy).toBe('git-tree');
    const oldHead = first.snapshot.git_head;
    expect(typeof oldHead).toBe('string');

    const changedFile = path.join(projectRoot, 'Context', 'units', 'CTX-007.md');
    await fs.appendFile(changedFile, '\n', 'utf8');
    await runGit(projectRoot, ['add', '-A']);
    await runGit(projectRoot, ['commit', '-m', 'change']);

    const spy = vi.spyOn(contextIo, 'parseContextUnitsFromFile');
    const second = await loadStoreSnapshot({
      projectRoot,
      cachePath: '.cad/cache/store-snapshot.json'
    });
    expect(second.snapshot.fingerprint_strategy).toBe('git-tree');
    expect(second.snapshot.git_head).toBeTruthy();
    expect(second.snapshot.git_head).not.toBe(oldHead);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(path.resolve(spy.mock.calls[0]?.[0] ?? '')).toBe(path.resolve(changedFile));
    spy.mockRestore();
  }, 30_000);
});
