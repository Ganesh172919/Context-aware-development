/**
 * Tests for persistent context retrieval/search caches (`src/runtime/contextCache.ts`).
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildContextPackage } from '../src/context-engine/retrieval.js';
import { semanticSearchContextUnits } from '../src/context-engine/semanticSearch.js';
import {
  clearContextCachesForKey,
  gcContextCaches,
  loadRetrievalCorpusCache,
  loadSemsearchEmbeddingCache,
  resolveContextCacheKey,
  warmRetrievalCorpusCache,
  warmSemsearchEmbeddingCache
} from '../src/runtime/contextCache.js';
import { loadStoreSnapshot } from '../src/runtime/storeCache.js';

const tempDirs: string[] = [];

async function makeFixtureProject(): Promise<string> {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-context-cache-'));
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

function toNativePath(projectRoot: string, posixPath: string): string {
  return path.resolve(projectRoot, ...posixPath.split('/'));
}

describe('context cache', () => {
  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('serializes retrieval + semsearch caches and loads them back', async () => {
    const projectRoot = await makeFixtureProject();
    const snapshot = await loadStoreSnapshot({
      projectRoot,
      cachePath: '.cad/cache/store-snapshot.json',
      forceRefresh: true
    });
    const key = resolveContextCacheKey(snapshot.snapshot.fingerprints);

    await warmRetrievalCorpusCache({
      projectRoot,
      units: snapshot.snapshot.payload.context_units,
      fingerprints: snapshot.snapshot.fingerprints
    });
    const retrieval = await loadRetrievalCorpusCache({ projectRoot, key });
    expect(retrieval.cacheHit).toBe(true);
    if (retrieval.cacheHit) {
      expect(retrieval.caches.haystackCache.size).toBeGreaterThan(0);
      expect(retrieval.caches.token_df.size).toBeGreaterThan(0);
      expect(retrieval.caches.related_graph.size).toBeGreaterThan(0);
      expect(retrieval.caches.cost_chars_by_id.size).toBeGreaterThan(0);
      expect(retrieval.caches.index.token_postings.size).toBeGreaterThan(0);
      expect(retrieval.caches.index.component_postings.size).toBeGreaterThan(0);
    }

    await warmSemsearchEmbeddingCache({
      projectRoot,
      units: snapshot.snapshot.payload.context_units,
      fingerprints: snapshot.snapshot.fingerprints,
      dims: 256
    });
    const semsearch = await loadSemsearchEmbeddingCache({ projectRoot, key, dims: 256 });
    expect(semsearch.cacheHit).toBe(true);
    if (semsearch.cacheHit) {
      expect(semsearch.cache.dims).toBe(256);
      expect(semsearch.cache.vectors.size).toBeGreaterThan(0);
    }
  }, 25_000);

  it('invalidates cache key when a context unit file changes', async () => {
    const projectRoot = await makeFixtureProject();
    const first = await loadStoreSnapshot({
      projectRoot,
      cachePath: '.cad/cache/store-snapshot.json',
      forceRefresh: true
    });
    const firstKey = resolveContextCacheKey(first.snapshot.fingerprints);

    await warmRetrievalCorpusCache({
      projectRoot,
      units: first.snapshot.payload.context_units,
      fingerprints: first.snapshot.fingerprints
    });
    const firstLoaded = await loadRetrievalCorpusCache({ projectRoot, key: firstKey });
    expect(firstLoaded.cacheHit).toBe(true);

    const contextFingerprint = first.snapshot.fingerprints.find(
      (entry) => entry.path.startsWith('Context/') && entry.path.toLowerCase().endsWith('.md')
    );
    expect(contextFingerprint).toBeTruthy();
    if (!contextFingerprint) return;
    await fs.appendFile(toNativePath(projectRoot, contextFingerprint.path), '\n', 'utf8');

    const second = await loadStoreSnapshot({
      projectRoot,
      cachePath: '.cad/cache/store-snapshot.json'
    });
    const secondKey = resolveContextCacheKey(second.snapshot.fingerprints);
    expect(secondKey).not.toBe(firstKey);

    const secondLoaded = await loadRetrievalCorpusCache({ projectRoot, key: secondKey });
    expect(secondLoaded.cacheHit).toBe(false);

    const removed = await clearContextCachesForKey({ projectRoot, key: firstKey });
    expect(removed.length).toBeGreaterThan(0);
  }, 25_000);

  it('preserves package/semsearch results when using warmed caches', async () => {
    const projectRoot = await makeFixtureProject();
    const snapshot = await loadStoreSnapshot({
      projectRoot,
      cachePath: '.cad/cache/store-snapshot.json',
      forceRefresh: true
    });
    const key = resolveContextCacheKey(snapshot.snapshot.fingerprints);
    const units = snapshot.snapshot.payload.context_units;
    const goals = snapshot.snapshot.payload.goals
      .filter((goal) => goal.status === 'active')
      .map((goal) => ({
        id: goal.id,
        statement: goal.statement,
        related_context: goal.related_context
      }));

    await warmRetrievalCorpusCache({
      projectRoot,
      units,
      fingerprints: snapshot.snapshot.fingerprints
    });
    const loadedRetrieval = await loadRetrievalCorpusCache({ projectRoot, key });
    expect(loadedRetrieval.cacheHit).toBe(true);
    if (!loadedRetrieval.cacheHit) return;

    const baselinePackage = buildContextPackage({
      units,
      task: 'goal alignment reliability hardening',
      goals
    });
    const cachedPackage = buildContextPackage({
      units,
      task: 'goal alignment reliability hardening',
      goals,
      haystackCache: loadedRetrieval.caches.haystackCache,
      tokenDocumentFrequency: loadedRetrieval.caches.token_df,
      relatedGraph: loadedRetrieval.caches.related_graph,
      costCharsById: loadedRetrieval.caches.cost_chars_by_id,
      corpusIndex: loadedRetrieval.caches.index
    });
    expect(cachedPackage.units.map((item) => item.unit.id)).toEqual(
      baselinePackage.units.map((item) => item.unit.id)
    );

    await warmSemsearchEmbeddingCache({
      projectRoot,
      units,
      fingerprints: snapshot.snapshot.fingerprints,
      dims: 512
    });
    const loadedSemsearch = await loadSemsearchEmbeddingCache({ projectRoot, key, dims: 512 });
    expect(loadedSemsearch.cacheHit).toBe(true);
    if (!loadedSemsearch.cacheHit) return;

    const baselineSearch = semanticSearchContextUnits(units, 'goal alignment reliability', {
      dims: 512,
      limit: 10
    });
    const cachedSearch = semanticSearchContextUnits(units, 'goal alignment reliability', {
      dims: 512,
      limit: 10,
      embeddingCache: loadedSemsearch.cache
    });
    expect(cachedSearch.map((item) => item.unit.id)).toEqual(
      baselineSearch.map((item) => item.unit.id)
    );
  }, 25_000);

  it('garbage-collects stale-key and age-expired context cache artifacts', async () => {
    const projectRoot = await makeFixtureProject();
    const snapshot = await loadStoreSnapshot({
      projectRoot,
      cachePath: '.cad/cache/store-snapshot.json',
      forceRefresh: true
    });
    const key = resolveContextCacheKey(snapshot.snapshot.fingerprints);
    const units = snapshot.snapshot.payload.context_units;

    const retrieval = await warmRetrievalCorpusCache({
      projectRoot,
      units,
      fingerprints: snapshot.snapshot.fingerprints
    });
    expect(retrieval.key).toBe(key);

    const oldSemsearch = await warmSemsearchEmbeddingCache({
      projectRoot,
      units,
      fingerprints: snapshot.snapshot.fingerprints,
      dims: 256
    });
    const oldTime = new Date('2020-01-01T00:00:00.000Z');
    await fs.utimes(oldSemsearch.cachePath, oldTime, oldTime);

    const foreignPath = path.join(
      projectRoot,
      '.cad',
      'cache',
      'context',
      `retrieval-corpus.v3.active.foreign-key.json`
    );
    await fs.mkdir(path.dirname(foreignPath), { recursive: true });
    await fs.writeFile(foreignPath, '{}\n', 'utf8');

    const gc = await gcContextCaches({
      projectRoot,
      key,
      keepDays: 14,
      nowMs: Date.now()
    });
    expect(gc.removed).toBeGreaterThanOrEqual(2);
    expect(gc.removed_for_key_mismatch).toBeGreaterThanOrEqual(1);
    expect(gc.removed_for_age).toBeGreaterThanOrEqual(1);
    expect(gc.removed_paths.some((item) => item.includes('foreign-key'))).toBe(true);
    expect(gc.removed_paths.some((item) => item.includes('semsearch-embeddings.v1.256'))).toBe(
      true
    );
  }, 25_000);
});
