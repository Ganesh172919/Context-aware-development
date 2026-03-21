/**
 * Tests for optional embedding cache (`src/context-engine/embeddings/cache.ts`).
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadEmbeddingCache, warmEmbeddingCache } from '../src/context-engine/embeddings/cache.js';
import { contextUnitToEmbeddingText } from '../src/context-engine/embeddings/contextText.js';
import { l2NormalizeToFloat32 } from '../src/context-engine/embeddings/math.js';
import { createMockEmbeddingProvider } from '../src/context-engine/embeddings/providers/mock.js';
import { loadStoreSnapshot } from '../src/runtime/storeCache.js';
import { runCadCli } from './helpers/exec.js';

const tempDirs: string[] = [];

async function makeFixtureProject(): Promise<string> {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-embeddings-cache-'));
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

describe('embedding cache', () => {
  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('writes and loads embedding caches keyed by fingerprint', async () => {
    const projectRoot = await makeFixtureProject();
    const snapshot = await loadStoreSnapshot({
      projectRoot,
      cachePath: '.cad/cache/store-snapshot.json',
      forceRefresh: true
    });

    const fingerprint = snapshot.snapshot.fingerprint_key;
    const units = snapshot.snapshot.payload.context_units
      .slice()
      .sort((a, b) => a.id.localeCompare(b.id));

    const provider = createMockEmbeddingProvider({ dims: 32, model: 'mock-test' });
    const rows = await provider.embed(units.map((unit) => contextUnitToEmbeddingText(unit)));
    expect(rows.length).toBe(units.length);

    const vectors = new Map<string, Float32Array>();
    for (let i = 0; i < units.length; i += 1) {
      const unit = units[i];
      const row = rows[i];
      if (!unit || !row) continue;
      vectors.set(unit.id, l2NormalizeToFloat32(row));
    }

    await expect(
      warmEmbeddingCache({
        fingerprint,
        provider: provider.id,
        model: provider.model,
        vectors,
        projectRoot,
        cachePolicy: 'read-only'
      })
    ).rejects.toThrow(/read-only/i);

    await warmEmbeddingCache({
      fingerprint,
      provider: provider.id,
      model: provider.model,
      vectors,
      projectRoot,
      cachePolicy: 'read-write'
    });

    const loaded = await loadEmbeddingCache({
      fingerprint,
      provider: provider.id,
      model: provider.model,
      projectRoot
    });
    expect(loaded.cacheHit).toBe(true);
    if (!loaded.cacheHit) return;
    expect(loaded.dims).toBe(32);
    expect(loaded.vectors.size).toBe(vectors.size);
  }, 30_000);

  it('misses cache after store fingerprint changes', async () => {
    const projectRoot = await makeFixtureProject();
    const first = await loadStoreSnapshot({
      projectRoot,
      cachePath: '.cad/cache/store-snapshot.json',
      forceRefresh: true
    });
    const firstFingerprint = first.snapshot.fingerprint_key;
    const units = first.snapshot.payload.context_units
      .slice()
      .sort((a, b) => a.id.localeCompare(b.id));
    const provider = createMockEmbeddingProvider({ dims: 16, model: 'mock-test' });
    const rows = await provider.embed(units.map((unit) => contextUnitToEmbeddingText(unit)));

    const vectors = new Map<string, Float32Array>();
    for (let i = 0; i < units.length; i += 1) {
      const unit = units[i];
      const row = rows[i];
      if (!unit || !row) continue;
      vectors.set(unit.id, l2NormalizeToFloat32(row));
    }

    await warmEmbeddingCache({
      fingerprint: firstFingerprint,
      provider: provider.id,
      model: provider.model,
      vectors,
      projectRoot,
      cachePolicy: 'read-write'
    });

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
    const secondFingerprint = second.snapshot.fingerprint_key;
    expect(secondFingerprint).not.toBe(firstFingerprint);

    const secondLoaded = await loadEmbeddingCache({
      fingerprint: secondFingerprint,
      provider: provider.id,
      model: provider.model,
      projectRoot
    });
    expect(secondLoaded.cacheHit).toBe(false);
  }, 30_000);

  it('enforces read-only cache policy for embedding semsearch', async () => {
    const projectRoot = await makeFixtureProject();

    const env = { ...process.env, CAD_CACHE_POLICY: 'read-only' };
    try {
      await runCadCli(
        [
          'ctx',
          'semsearch',
          'goal alignment reliability',
          '--load-mode',
          'full',
          '--backend',
          'embedding',
          '--embed-provider',
          'mock',
          '--embed-model',
          'mock-test',
          '--project-root',
          projectRoot,
          '--json'
        ],
        { env, timeoutMs: 60_000 }
      );
    } catch (error) {
      const failure = error as { stdout?: string; stderr?: string; message?: string };
      const combined = `${failure.stdout ?? ''}\n${failure.stderr ?? ''}\n${failure.message ?? ''}`;
      expect(combined).toContain('Embedding cache miss');
      return;
    }
    throw new Error('Expected semsearch embedding to fail under read-only cache policy');
  }, 60_000);

  it('keeps hybrid semsearch deterministic once embeddings are cached', async () => {
    const projectRoot = await makeFixtureProject();

    await runCadCli(
      [
        'ctx',
        'embed',
        'warm',
        '--provider',
        'mock',
        '--model',
        'mock-test',
        '--project-root',
        projectRoot,
        '--json'
      ],
      { timeoutMs: 60_000 }
    );

    const first = await runCadCli(
      [
        'ctx',
        'semsearch',
        'goal alignment reliability',
        '--load-mode',
        'full',
        '--backend',
        'hybrid',
        '--embed-provider',
        'mock',
        '--embed-model',
        'mock-test',
        '--limit',
        '10',
        '--project-root',
        projectRoot,
        '--json'
      ],
      { timeoutMs: 60_000 }
    );
    const second = await runCadCli(
      [
        'ctx',
        'semsearch',
        'goal alignment reliability',
        '--load-mode',
        'full',
        '--backend',
        'hybrid',
        '--embed-provider',
        'mock',
        '--embed-model',
        'mock-test',
        '--limit',
        '10',
        '--project-root',
        projectRoot,
        '--json'
      ],
      { timeoutMs: 60_000 }
    );

    const parsedFirst = JSON.parse(first.stdout) as Array<{ id?: string; unit?: { id: string } }>;
    const parsedSecond = JSON.parse(second.stdout) as Array<{ id?: string; unit?: { id: string } }>;
    const idsFirst = parsedFirst.map((entry) => entry.id ?? entry.unit?.id).filter(Boolean);
    const idsSecond = parsedSecond.map((entry) => entry.id ?? entry.unit?.id).filter(Boolean);
    expect(idsSecond).toEqual(idsFirst);
  }, 60_000);
});
