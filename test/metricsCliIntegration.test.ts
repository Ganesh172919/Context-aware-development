/**
 * Integration tests for the `cad metrics` CLI surface.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runTsxCli } from './helpers/exec.js';
const tempDirs: string[] = [];

async function createTempRoot(prefix: string): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(root);
  return root;
}

async function runCli(args: string[]): Promise<{ stdout: string; stderr: string }> {
  return runTsxCli(args, { timeoutMs: 30_000 });
}

describe('metrics CLI adoption inputs', () => {
  afterEach(async () => {
    while (tempDirs.length > 0) {
      const next = tempDirs.pop();
      if (!next) continue;
      await fs.rm(next, { recursive: true, force: true });
    }
  });

  it('reads task session, analytics, and feedback files from custom paths', async () => {
    const root = await createTempRoot('cad-metrics-integration-');
    const sessionsDir = path.join(root, 'task-sessions');
    const analyticsFile = path.join(root, 'analytics-events.jsonl');
    const feedbackFile = path.join(root, 'feedback-events.jsonl');
    await fs.mkdir(sessionsDir, { recursive: true });

    const sessions = [
      {
        id: 'TSK-AAAABBBB',
        status: 'completed',
        task: 'Adoption baseline batch',
        strategy: 'adaptive-v1',
        created_at: '2026-02-11T09:00:00.000Z',
        updated_at: '2026-02-11T10:00:00.000Z',
        started_on: '2026-02-11',
        completed_on: '2026-02-11',
        outcome_success: true,
        iteration_id: 'ITER-001',
        active_goal_ids: ['GOAL-001'],
        context_package_ids: ['CTX-012'],
        checkpoint_history: [],
        decision_ids: ['DEC-011'],
        context_ids: ['CTX-014']
      },
      {
        id: 'TSK-CCCCDDDD',
        status: 'completed',
        task: 'Docs governance pass',
        strategy: 'hybrid-v2',
        created_at: '2026-02-12T09:00:00.000Z',
        updated_at: '2026-02-12T10:00:00.000Z',
        started_on: '2026-02-12',
        completed_on: '2026-02-12',
        outcome_success: true,
        iteration_id: 'ITER-002',
        active_goal_ids: ['GOAL-001'],
        context_package_ids: ['CTX-013'],
        checkpoint_history: [],
        decision_ids: ['DEC-013'],
        context_ids: ['CTX-013']
      },
      {
        id: 'TSK-EEEFFFFF',
        status: 'abandoned',
        task: 'Cancelled experiment',
        strategy: 'legacy',
        created_at: '2026-02-13T09:00:00.000Z',
        updated_at: '2026-02-13T09:30:00.000Z',
        started_on: '2026-02-13',
        outcome_success: false,
        iteration_id: 'ITER-003',
        active_goal_ids: ['GOAL-001'],
        context_package_ids: ['CTX-012'],
        checkpoint_history: [],
        decision_ids: [],
        context_ids: []
      }
    ];

    for (const session of sessions) {
      await fs.writeFile(
        path.join(sessionsDir, `${session.id}.json`),
        `${JSON.stringify(session, null, 2)}\n`,
        'utf8'
      );
    }

    const analyticsEvents = [
      {
        id: 'PEV-AAAABBBB',
        recorded_at: '2026-02-11T09:05:00.000Z',
        type: 'task_start',
        session_id: 'TSK-AAAABBBB',
        task: 'Adoption baseline batch'
      },
      {
        id: 'PEV-CCCCDDDD',
        recorded_at: '2026-02-12T09:30:00.000Z',
        type: 'task_checkpoint',
        session_id: 'TSK-CCCCDDDD',
        task: 'Docs governance pass'
      },
      {
        id: 'PEV-EEEFFFFF',
        recorded_at: '2026-02-12T10:10:00.000Z',
        type: 'task_close',
        session_id: 'TSK-CCCCDDDD',
        task: 'Docs governance pass'
      }
    ];
    await fs.writeFile(
      analyticsFile,
      `${analyticsEvents.map((event) => JSON.stringify(event)).join('\n')}\n`,
      'utf8'
    );

    const feedbackEvents = [
      {
        id: 'FDB-AAAABBBB',
        recorded_at: '2026-02-11T10:05:00.000Z',
        task: 'Adoption baseline batch',
        accepted_ids: ['CTX-012'],
        rejected_ids: ['CTX-003'],
        strategy: 'adaptive-v1'
      },
      {
        id: 'FDB-CCCCDDDD',
        recorded_at: '2026-02-12T10:15:00.000Z',
        task: 'Docs governance pass',
        accepted_ids: ['CTX-013'],
        rejected_ids: ['CTX-004'],
        strategy: 'hybrid-v2'
      }
    ];
    await fs.writeFile(
      feedbackFile,
      `${feedbackEvents.map((event) => JSON.stringify(event)).join('\n')}\n`,
      'utf8'
    );

    const res = await runCli([
      'metrics',
      '--json',
      '--sessions-dir',
      sessionsDir,
      '--analytics-file',
      analyticsFile,
      '--feedback-file',
      feedbackFile
    ]);
    const json = JSON.parse(res.stdout) as {
      task_sessions: { total: number; completed: number; completion_rate: number };
      protocol_compliance: {
        sessions_with_protocol_events: number;
        full_protocol_rate: number;
      };
      productivity: { events: number; by_type: Record<string, number> };
      retrieval: { feedback_events: number };
    };

    expect(json.task_sessions.total).toBe(3);
    expect(json.task_sessions.completed).toBe(2);
    expect(json.task_sessions.completion_rate).toBeCloseTo(2 / 3, 6);
    expect(json.protocol_compliance.sessions_with_protocol_events).toBe(0);
    expect(json.protocol_compliance.full_protocol_rate).toBe(0);
    expect(json.productivity.events).toBe(3);
    expect(json.productivity.by_type.task_start).toBe(1);
    expect(json.productivity.by_type.task_checkpoint).toBe(1);
    expect(json.productivity.by_type.task_close).toBe(1);
    expect(json.retrieval.feedback_events).toBe(2);
  }, 20_000);

  it('writes a deterministic anonymized adoption snapshot artifact', async () => {
    const root = await createTempRoot('cad-metrics-snapshot-');
    const sessionsDir = path.join(root, 'task-sessions');
    const analyticsFile = path.join(root, 'analytics-events.jsonl');
    const feedbackFile = path.join(root, 'feedback-events.jsonl');
    const snapshotDir = path.join(root, 'snapshots');
    await fs.mkdir(sessionsDir, { recursive: true });

    const session = {
      id: 'TSK-AAAABBBB',
      status: 'completed',
      task: 'Snapshot determinism task',
      strategy: 'adaptive-v1',
      created_at: '2026-02-11T09:00:00.000Z',
      updated_at: '2026-02-11T10:00:00.000Z',
      started_on: '2026-02-11',
      completed_on: '2026-02-11',
      outcome_success: true,
      iteration_id: 'ITER-001',
      active_goal_ids: ['GOAL-001'],
      context_package_ids: ['CTX-012'],
      checkpoint_history: [],
      decision_ids: ['DEC-011'],
      context_ids: ['CTX-014']
    };
    await fs.writeFile(
      path.join(sessionsDir, `${session.id}.json`),
      `${JSON.stringify(session, null, 2)}\n`,
      'utf8'
    );

    await fs.writeFile(
      analyticsFile,
      `${JSON.stringify({
        id: 'PEV-AAAABBBB',
        recorded_at: '2026-02-11T10:05:00.000Z',
        type: 'task_start',
        session_id: session.id,
        task: session.task
      })}\n`,
      'utf8'
    );
    await fs.writeFile(
      feedbackFile,
      `${JSON.stringify({
        id: 'FDB-AAAABBBB',
        recorded_at: '2026-02-11T10:10:00.000Z',
        task: session.task,
        accepted_ids: ['CTX-012'],
        rejected_ids: ['CTX-003'],
        strategy: 'adaptive-v1'
      })}\n`,
      'utf8'
    );

    await runCli([
      'metrics',
      '--json',
      '--sessions-dir',
      sessionsDir,
      '--analytics-file',
      analyticsFile,
      '--feedback-file',
      feedbackFile,
      '--snapshot',
      snapshotDir
    ]);
    const snapshotPath = path.join(snapshotDir, 'adoption-snapshot.v1.json');
    const firstRaw = await fs.readFile(snapshotPath, 'utf8');
    const first = JSON.parse(firstRaw) as {
      schema: string;
      schema_version: number;
      metrics: {
        task_sessions_total: number;
        retrieval_feedback_events: number;
        task_sessions_with_plan_summary?: number;
        task_sessions_with_protocol_events?: number;
        protocol_events_total?: number;
      };
      sessions: Array<{ session_id: string }>;
    };
    expect(first.schema).toBe('cad.adoption_snapshot');
    expect(first.schema_version).toBe(1);
    expect(first.metrics.task_sessions_total).toBe(1);
    expect(first.metrics.retrieval_feedback_events).toBe(1);
    expect(first.metrics.task_sessions_with_plan_summary ?? 0).toBeGreaterThanOrEqual(0);
    expect(first.metrics.task_sessions_with_protocol_events ?? 0).toBeGreaterThanOrEqual(0);
    expect(first.metrics.protocol_events_total ?? 0).toBeGreaterThanOrEqual(0);
    expect(first.sessions[0]?.session_id).toMatch(/^ANON-[A-Z0-9]{8}$/);
    expect(firstRaw).not.toContain('TSK-AAAABBBB');
    expect(firstRaw).not.toContain('Snapshot determinism task');

    await runCli([
      'metrics',
      '--json',
      '--sessions-dir',
      sessionsDir,
      '--analytics-file',
      analyticsFile,
      '--feedback-file',
      feedbackFile,
      '--snapshot',
      snapshotDir
    ]);
    const secondRaw = await fs.readFile(snapshotPath, 'utf8');
    expect(secondRaw).toBe(firstRaw);
  }, 20_000);
});
