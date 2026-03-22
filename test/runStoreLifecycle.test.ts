import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  clearRunCancelToken,
  listLocalRuns,
  readRunCancelRequestedAt,
  readRunSummary,
  refreshRunLifecycle,
  requestRunCancel,
  touchRunHeartbeat,
  writeRunSummary
} from '../src/agent/runStore.js';
import type { AgentRunSummary } from '../src/agent/runSchema.js';

function buildSummary(runId: string, updatedAt: string): AgentRunSummary {
  return {
    schema_version: 1,
    id: runId,
    requirement: 'Exercise local run lifecycle behavior in tests',
    status: 'running',
    created_at: updatedAt,
    updated_at: updatedAt,
    started_at: updatedAt,
    execution: {
      mode: 'staged',
      validation_profile: 'fast',
      timeout_seconds: 60,
      stale_after_seconds: 1,
      last_heartbeat_at: updatedAt
    }
  };
}

describe('runStore lifecycle', () => {
  it('marks old running runs as stale during refresh', async () => {
    const projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-run-store-'));
    const runId = '11111111-1111-4111-8111-111111111111';
    const updatedAt = '2025-01-01T00:00:00.000Z';

    await writeRunSummary(projectRoot, buildSummary(runId, updatedAt));

    const refreshed = await refreshRunLifecycle(projectRoot, runId, { staleAfterMs: 1 });
    expect(refreshed?.status).toBe('stale');
    expect(refreshed?.execution?.interruption_reason).toBe('stale_timeout');
    expect(refreshed?.error).toContain('stale');
  });

  it('records cancel requests on disk and in the summary', async () => {
    const projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-run-cancel-'));
    const runId = '22222222-2222-4222-8222-222222222222';
    const updatedAt = new Date().toISOString();

    await writeRunSummary(projectRoot, buildSummary(runId, updatedAt));
    const updated = await requestRunCancel(projectRoot, runId);

    expect(updated?.execution?.cancel_requested_at).toBeTruthy();
    expect(await readRunCancelRequestedAt(projectRoot, runId)).toBeTruthy();

    await clearRunCancelToken(projectRoot, runId);
    expect(await readRunCancelRequestedAt(projectRoot, runId)).toBeNull();
  });

  it('touches heartbeats and refreshes stale runs during list', async () => {
    const projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-run-heartbeat-'));
    const freshRunId = '33333333-3333-4333-8333-333333333333';
    const staleRunId = '44444444-4444-4444-8444-444444444444';
    const oldTimestamp = '2025-01-01T00:00:00.000Z';

    await writeRunSummary(projectRoot, buildSummary(freshRunId, new Date().toISOString()));
    await writeRunSummary(projectRoot, buildSummary(staleRunId, oldTimestamp));
    await touchRunHeartbeat(projectRoot, freshRunId);

    const runs = await listLocalRuns(projectRoot);
    const fresh = runs.find((run) => run.id === freshRunId);
    const stale = runs.find((run) => run.id === staleRunId);

    expect(fresh?.status).toBe('running');
    expect(stale?.status).toBe('stale');

    const refreshedFresh = await readRunSummary(projectRoot, freshRunId);
    expect(refreshedFresh?.execution?.last_heartbeat_at).toBeTruthy();
  });
});
