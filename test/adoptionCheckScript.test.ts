/**
 * Integration-ish tests for the adoption signals checker script.
 *
 * Exercises `scripts/ops/check-adoption-signals.mjs` behavior and output shape,
 * since it is used as an ops/release gate in `npm run adoption:check`.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runNode, runNodeExpectFailure } from './helpers/exec.js';

const tempDirs: string[] = [];

async function createTempRoot(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-adoption-check-'));
  tempDirs.push(root);
  return root;
}

async function runScript(args: string[]): Promise<{ stdout: string; stderr: string }> {
  const scriptPath = path.resolve(process.cwd(), 'scripts', 'ops', 'check-adoption-signals.mjs');
  return runNode([scriptPath, ...args], { timeoutMs: 40_000 });
}

function buildIterationYaml(id: string, completed: string) {
  return `id: ${id}
objective: Adoption work
status: completed
goals_served: [GOAL-001]
decisions_created: [DEC-011]
components_touched: [COMP-003]
context_updated: [CTX-014]
start_state: {}
changes:
  files:
    - src/cli/metricsCommands.ts
end_state: {}
outcome:
  success: true
  unexpected_results: []
timestamps:
  started: 2026-02-10
  completed: ${completed}
tags: [adoption]
`;
}

function buildFeedbackLine(index: number): string {
  const token = String(index).padStart(8, '0');
  return JSON.stringify({
    id: `FDB-${token}`,
    recorded_at: `2026-02-${String((index % 28) + 1).padStart(2, '0')}T10:00:00.000Z`,
    task: `Task ${index}`,
    accepted_ids: ['CTX-012'],
    rejected_ids: ['CTX-003'],
    strategy: 'adaptive-v1'
  });
}

function buildSession(index: number, status: 'completed' | 'abandoned') {
  const idToken = String(index).padStart(8, '0');
  const date = `2026-02-${String((index % 28) + 1).padStart(2, '0')}`;
  const completedOn = status === 'completed' ? date : undefined;
  return {
    id: `TSK-${idToken}`,
    status,
    task: `Session ${index}`,
    strategy: index % 2 === 0 ? 'adaptive-v1' : 'hybrid-v2',
    created_at: `${date}T09:00:00.000Z`,
    updated_at: `${date}T10:00:00.000Z`,
    started_on: date,
    ...(completedOn
      ? { completed_on: completedOn, outcome_success: true }
      : { outcome_success: false }),
    active_goal_ids: ['GOAL-001'],
    context_package_ids: ['CTX-012'],
    checkpoint_history: [],
    decision_ids: [],
    context_ids: []
  };
}

describe('check-adoption-signals script', () => {
  afterEach(async () => {
    while (tempDirs.length > 0) {
      const next = tempDirs.pop();
      if (!next) continue;
      await fs.rm(next, { recursive: true, force: true });
    }
  });

  it('passes when daily-use thresholds are satisfied from live local data', async () => {
    const root = await createTempRoot();
    const iterationsRoot = path.join(root, 'Iterations');
    const unitsDir = path.join(iterationsRoot, 'units');
    const feedbackFile = path.join(root, '.cad', 'feedback', 'events.jsonl');
    const sessionsDir = path.join(root, '.cad', 'task-sessions');
    const analyticsFile = path.join(root, '.cad', 'analytics', 'events.jsonl');
    await fs.mkdir(unitsDir, { recursive: true });
    await fs.mkdir(sessionsDir, { recursive: true });
    await fs.mkdir(path.dirname(feedbackFile), { recursive: true });
    await fs.mkdir(path.dirname(analyticsFile), { recursive: true });

    for (let i = 1; i <= 8; i += 1) {
      await fs.writeFile(
        path.join(unitsDir, `ITER-${String(i).padStart(3, '0')}.md`),
        buildIterationYaml(
          `ITER-${String(i).padStart(3, '0')}`,
          `2026-02-${String(10 + i).padStart(2, '0')}`
        )
      );
    }

    const feedbackLines = Array.from({ length: 40 }, (_, idx) => buildFeedbackLine(idx + 1));
    await fs.writeFile(feedbackFile, `${feedbackLines.join('\n')}\n`, 'utf8');

    const sessions = [
      ...Array.from({ length: 14 }, (_, idx) => buildSession(idx + 1, 'completed')),
      ...Array.from({ length: 6 }, (_, idx) => buildSession(20 + idx + 1, 'abandoned'))
    ];
    for (const session of sessions) {
      await fs.writeFile(
        path.join(sessionsDir, `${session.id}.json`),
        `${JSON.stringify(session, null, 2)}\n`,
        'utf8'
      );
    }

    const analyticsEvents = Array.from({ length: 60 }, (_, idx) => ({
      id: `PEV-${String(idx + 1).padStart(8, '0')}`,
      recorded_at: `2026-02-${String((idx % 28) + 1).padStart(2, '0')}T09:00:00.000Z`,
      type: idx % 3 === 0 ? 'task_start' : idx % 3 === 1 ? 'task_checkpoint' : 'task_close',
      session_id: sessions[idx % sessions.length]?.id,
      task: `Session ${idx + 1}`
    }));
    await fs.writeFile(
      analyticsFile,
      `${analyticsEvents.map((event) => JSON.stringify(event)).join('\n')}\n`,
      'utf8'
    );

    const result = await runScript([
      '--json',
      '--project-root',
      root,
      '--iterations-root',
      'Iterations',
      '--feedback-file',
      '.cad/feedback/events.jsonl',
      '--sessions-dir',
      '.cad/task-sessions',
      '--analytics-file',
      '.cad/analytics/events.jsonl'
    ]);
    const json = JSON.parse(result.stdout) as {
      ok: boolean;
      metrics: {
        iterations_total: number;
        feedback_events: number;
        task_sessions_total: number;
        task_completion_rate: number;
      };
    };
    expect(json.ok).toBe(true);
    expect(json.metrics.iterations_total).toBe(8);
    expect(json.metrics.feedback_events).toBe(40);
    expect(json.metrics.task_sessions_total).toBe(20);
    expect(json.metrics.task_completion_rate).toBe(0.7);
  }, 30_000);

  it('fails when thresholds are not met', async () => {
    const root = await createTempRoot();
    const iterationsRoot = path.join(root, 'Iterations');
    const unitsDir = path.join(iterationsRoot, 'units');
    const feedbackFile = path.join(root, '.cad', 'feedback', 'events.jsonl');
    const sessionsDir = path.join(root, '.cad', 'task-sessions');
    const analyticsFile = path.join(root, '.cad', 'analytics', 'events.jsonl');
    await fs.mkdir(unitsDir, { recursive: true });
    await fs.mkdir(sessionsDir, { recursive: true });
    await fs.mkdir(path.dirname(feedbackFile), { recursive: true });
    await fs.mkdir(path.dirname(analyticsFile), { recursive: true });

    await fs.writeFile(
      path.join(unitsDir, 'ITER-001.md'),
      buildIterationYaml('ITER-001', '2026-02-10')
    );
    await fs.writeFile(feedbackFile, `${buildFeedbackLine(1)}\n`, 'utf8');

    const session = buildSession(1, 'abandoned');
    await fs.writeFile(
      path.join(sessionsDir, `${session.id}.json`),
      `${JSON.stringify(session, null, 2)}\n`,
      'utf8'
    );
    await fs.writeFile(
      analyticsFile,
      `${JSON.stringify({
        id: 'PEV-00000001',
        recorded_at: '2026-02-11T09:00:00.000Z',
        type: 'task_start',
        session_id: session.id,
        task: session.task
      })}\n`,
      'utf8'
    );

    const scriptPath = path.resolve(process.cwd(), 'scripts', 'ops', 'check-adoption-signals.mjs');
    const failure = await runNodeExpectFailure(
      [
        scriptPath,
        '--json',
        '--project-root',
        root,
        '--iterations-root',
        'Iterations',
        '--feedback-file',
        '.cad/feedback/events.jsonl',
        '--sessions-dir',
        '.cad/task-sessions',
        '--analytics-file',
        '.cad/analytics/events.jsonl'
      ],
      { timeoutMs: 30_000 }
    );
    const json = JSON.parse(failure.stdout) as { ok: boolean; checks: Array<{ ok: boolean }> };
    expect(json.ok).toBe(false);
    expect(json.checks.some((check) => check.ok === false)).toBe(true);
  }, 30_000);
});
