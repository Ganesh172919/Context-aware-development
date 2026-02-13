import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildCognitionState } from '../src/cognition/kernel.js';
import { loadStoreSnapshot } from '../src/runtime/storeCache.js';

const tempDirs: string[] = [];

async function makeFixtureProject(): Promise<string> {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-cognition-kernel-'));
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

describe('cognition kernel', () => {
  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('builds deterministic store-only cognition state', async () => {
    const projectRoot = await makeFixtureProject();
    const snapshotResult = await loadStoreSnapshot({
      projectRoot,
      cachePath: '.cad/cache/store-snapshot.json',
      forceRefresh: true
    });
    const snapshot = {
      fingerprint_key: snapshotResult.snapshot.fingerprint_key,
      payload: snapshotResult.snapshot.payload
    };

    const first = buildCognitionState({
      snapshot,
      options: {
        includeRuntimeInGraph: false,
        graphGeneratedAt: '2026-02-13T00:00:00.000Z'
      }
    });
    const second = buildCognitionState({
      snapshot,
      options: {
        includeRuntimeInGraph: false,
        graphGeneratedAt: '2026-02-13T00:00:00.000Z'
      }
    });

    expect(first).toEqual(second);
    expect(first.version).toBe('cognition-state.v1');
    expect(first.graph.version).toBe('cognition-graph.v1');
    expect(first.metrics.node_counts.CTX).toBeGreaterThan(0);
  }, 20_000);

  it('can include runtime signals and fit acceptance priors', async () => {
    const projectRoot = await makeFixtureProject();
    const snapshotResult = await loadStoreSnapshot({
      projectRoot,
      cachePath: '.cad/cache/store-snapshot.json',
      forceRefresh: true
    });
    const snapshot = {
      fingerprint_key: snapshotResult.snapshot.fingerprint_key,
      payload: snapshotResult.snapshot.payload
    };
    const firstUnit = snapshot.payload.context_units[0];
    const secondUnit = snapshot.payload.context_units[1];
    expect(firstUnit?.id).toBeTruthy();
    expect(secondUnit?.id).toBeTruthy();
    if (!firstUnit?.id || !secondUnit?.id) return;

    const state = buildCognitionState({
      snapshot,
      runtime: {
        task_sessions: [
          {
            id: 'TSK-AAAAAAAA',
            status: 'in_progress',
            context_package_ids: [firstUnit.id],
            context_ids: [secondUnit.id]
          }
        ],
        feedback_events: [
          {
            id: 'FDB-AAAABBBB',
            accepted_ids: [firstUnit.id],
            rejected_ids: [secondUnit.id]
          },
          {
            id: 'FDB-AAAABBBC',
            accepted_ids: [firstUnit.id],
            rejected_ids: []
          }
        ],
        suggestions: [
          {
            id: 'SUG-AAAAAAAA',
            status: 'open',
            draft_related: [firstUnit.id]
          }
        ]
      },
      options: {
        includeRuntimeInGraph: true,
        includeAcceptanceModel: true,
        graphGeneratedAt: '2026-02-13T00:00:00.000Z',
        acceptanceModelOptions: { generatedAt: '2026-02-13T00:00:00.000Z' }
      }
    });

    expect(state.graph.nodes.some((node) => node.id === 'FDB-AAAABBBB')).toBe(true);
    expect(state.graph.nodes.some((node) => node.id === 'TSK-AAAAAAAA')).toBe(true);
    expect(state.acceptance_model?.version).toBe('acceptance-model.v1');
    expect(state.acceptance_model?.totals.events).toBe(2);
  }, 20_000);
});
