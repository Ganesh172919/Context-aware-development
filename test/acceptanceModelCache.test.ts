import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  AcceptanceFeedbackEvent,
  AcceptanceModelUnit
} from '../src/cognition/acceptanceModel.js';
import {
  clearAcceptanceModelCachesForKey,
  computeFeedbackFileFingerprint,
  gcAcceptanceModelCaches,
  getOrCreateAcceptanceModelCache,
  loadAcceptanceModelCache,
  resolveAcceptanceModelCacheKey
} from '../src/runtime/acceptanceModelCache.js';

const tempDirs: string[] = [];

async function makeTempProject(): Promise<string> {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-acceptance-cache-'));
  tempDirs.push(tmp);
  await fs.mkdir(path.join(tmp, '.cad', 'feedback'), { recursive: true });
  return tmp;
}

describe('acceptance model cache', () => {
  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('derives cache keys from feedback file fingerprints', async () => {
    const projectRoot = await makeTempProject();
    const feedbackFile = path.join(projectRoot, '.cad', 'feedback', 'events.jsonl');
    await fs.writeFile(feedbackFile, '{"id":"FDB-AAAABBBB"}\n', 'utf8');

    const first = await computeFeedbackFileFingerprint({ projectRoot });
    const firstKey = resolveAcceptanceModelCacheKey({
      store_fingerprint_key: 'store-key',
      feedback_fingerprint: first,
      feedback_min_events: 10
    });

    await fs.appendFile(feedbackFile, '{"id":"FDB-AAAABBBC"}\n', 'utf8');
    const second = await computeFeedbackFileFingerprint({ projectRoot });
    const secondKey = resolveAcceptanceModelCacheKey({
      store_fingerprint_key: 'store-key',
      feedback_fingerprint: second,
      feedback_min_events: 10
    });

    expect(second.path).toBe(first.path);
    expect(second.size).toBeGreaterThan(first.size);
    expect(secondKey).not.toBe(firstKey);
  });

  it('supports get-or-create, load, corruption fallback, clear, and gc', async () => {
    const projectRoot = await makeTempProject();
    const events: AcceptanceFeedbackEvent[] = [
      { id: 'FDB-AAAABBBB', accepted_ids: ['CTX-001'], rejected_ids: ['CTX-002'] },
      { id: 'FDB-AAAABBBC', accepted_ids: ['CTX-001'], rejected_ids: [] }
    ];
    const units: AcceptanceModelUnit[] = [
      { id: 'CTX-001', type: 'decision', components: ['comp-a'], tags: ['retrieval'] },
      { id: 'CTX-002', type: 'decision', components: ['comp-b'], tags: ['retrieval'] }
    ];

    const feedbackFingerprint = await computeFeedbackFileFingerprint({ projectRoot });
    const key = resolveAcceptanceModelCacheKey({
      store_fingerprint_key: 'store-key',
      feedback_fingerprint: feedbackFingerprint,
      feedback_min_events: 10
    });

    const first = await getOrCreateAcceptanceModelCache({
      key,
      events,
      units,
      projectRoot
    });
    expect(first.cacheHit).toBe(false);
    expect(first.model.version).toBe('acceptance-model.v1');

    const second = await getOrCreateAcceptanceModelCache({
      key,
      events,
      units,
      projectRoot
    });
    expect(second.cacheHit).toBe(true);

    const loaded = await loadAcceptanceModelCache({ key, projectRoot });
    expect(loaded.cacheHit).toBe(true);
    if (!loaded.cacheHit) return;
    expect(loaded.model.totals.events).toBe(2);

    await fs.writeFile(loaded.cachePath, '{not-json', 'utf8');
    const corrupted = await loadAcceptanceModelCache({ key, projectRoot });
    expect(corrupted.cacheHit).toBe(false);

    const foreignPath = path.join(
      projectRoot,
      '.cad',
      'cache',
      'cognition',
      'acceptance-model.v1.foreign-key.json'
    );
    await fs.mkdir(path.dirname(foreignPath), { recursive: true });
    await fs.writeFile(foreignPath, '{}\n', 'utf8');
    const gc = await gcAcceptanceModelCaches({
      key,
      keepDays: 14,
      nowMs: Date.now(),
      projectRoot
    });
    expect(gc.removed).toBeGreaterThanOrEqual(1);

    const removed = await clearAcceptanceModelCachesForKey({ key, projectRoot });
    expect(Array.isArray(removed)).toBe(true);
  }, 15_000);
});
