import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { afterEach, describe, expect, it } from 'vitest';
import { runNode, runNodeExpectFailure } from './helpers/exec.js';
import { listTaskSessions, readProductivityEvents } from '../src/runtime/taskSession.js';
import { readRetrievalFeedbackEvents } from '../src/runtime/feedbackStore.js';

const tempDirs: string[] = [];

async function makeFixtureProject(): Promise<string> {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-bundle-runtime-'));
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

async function runCad(
  args: string[],
  options: { cwd: string; expectFailure?: boolean }
): Promise<{ stdout: string; stderr: string }> {
  const repoRoot = process.cwd();
  const distCli = path.resolve(repoRoot, 'dist', 'cli.js');
  const tsxCli = path.resolve(repoRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  try {
    await fs.access(distCli);
    if (options.expectFailure) {
      return runNodeExpectFailure([distCli, ...args], { cwd: options.cwd, timeoutMs: 30_000 });
    }
    return runNode([distCli, ...args], { cwd: options.cwd, timeoutMs: 30_000 });
  } catch {
    if (options.expectFailure) {
      return runNodeExpectFailure([tsxCli, 'src/cli.ts', ...args], {
        cwd: options.cwd,
        timeoutMs: 30_000
      });
    }
    return runNode([tsxCli, 'src/cli.ts', ...args], { cwd: options.cwd, timeoutMs: 30_000 });
  }
}

async function seedRuntime(projectRoot: string): Promise<void> {
  const runtimeRoot = path.join(projectRoot, '.cad');
  await fs.mkdir(path.join(runtimeRoot, 'feedback'), { recursive: true });
  await fs.mkdir(path.join(runtimeRoot, 'analytics'), { recursive: true });
  await fs.mkdir(path.join(runtimeRoot, 'task-sessions'), { recursive: true });

  await fs.writeFile(
    path.join(runtimeRoot, 'feedback', 'events.jsonl'),
    `${JSON.stringify({
      id: 'FDB-AAAABBBB',
      recorded_at: '2026-02-13T10:00:00.000Z',
      task: 'Local feedback event',
      accepted_ids: ['CTX-001'],
      rejected_ids: [],
      strategy: 'hybrid-v2'
    })}\n`,
    'utf8'
  );
  await fs.writeFile(
    path.join(runtimeRoot, 'analytics', 'events.jsonl'),
    `${JSON.stringify({
      id: 'PEV-AAAABBBB',
      recorded_at: '2026-02-13T10:05:00.000Z',
      type: 'task_start',
      session_id: 'TSK-AAAABBBB',
      task: 'Local task'
    })}\n`,
    'utf8'
  );
  await fs.writeFile(
    path.join(runtimeRoot, 'task-sessions', 'TSK-AAAABBBB.json'),
    `${JSON.stringify(
      {
        id: 'TSK-AAAABBBB',
        status: 'in_progress',
        task: 'Local task',
        strategy: 'hybrid-v2',
        created_at: '2026-02-13T10:00:00.000Z',
        updated_at: '2026-02-13T10:00:00.000Z',
        started_on: '2026-02-13',
        active_goal_ids: ['GOAL-001'],
        context_package_ids: ['CTX-001'],
        checkpoint_history: [],
        decision_ids: [],
        context_ids: []
      },
      null,
      2
    )}\n`,
    'utf8'
  );
}

describe.sequential('bundle runtime merge', () => {
  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('imports runtime logs and sessions deterministically with merge-runtime', async () => {
    const projectRoot = await makeFixtureProject();
    await seedRuntime(projectRoot);

    const bundlePath = path.join(projectRoot, 'bundle-runtime.json');
    await fs.writeFile(
      bundlePath,
      `${JSON.stringify(
        {
          schema_version: 2,
          generated_at: '2026-02-13T12:00:00.000Z',
          context_units: [],
          goals: [],
          invariants: [],
          decisions: [],
          components: [],
          iterations: [],
          runtime: {
            feedback_events: [
              {
                id: 'FDB-BBBBCCCC',
                recorded_at: '2026-02-13T10:10:00.000Z',
                task: 'Incoming feedback event',
                accepted_ids: ['CTX-002'],
                rejected_ids: ['CTX-003'],
                strategy: 'adaptive-v1'
              }
            ],
            productivity_events: [
              {
                id: 'PEV-BBBBCCCC',
                recorded_at: '2026-02-13T10:15:00.000Z',
                type: 'task_checkpoint',
                session_id: 'TSK-BBBBCCCC',
                task: 'Incoming task'
              }
            ],
            task_sessions: [
              {
                id: 'TSK-BBBBCCCC',
                status: 'completed',
                task: 'Incoming task',
                strategy: 'adaptive-v1',
                created_at: '2026-02-13T10:10:00.000Z',
                updated_at: '2026-02-13T10:20:00.000Z',
                started_on: '2026-02-13',
                completed_on: '2026-02-13',
                outcome_success: true,
                active_goal_ids: ['GOAL-001'],
                context_package_ids: ['CTX-002'],
                checkpoint_history: [],
                decision_ids: [],
                context_ids: []
              }
            ]
          }
        },
        null,
        2
      )}\n`,
      'utf8'
    );

    await runCad(
      [
        'bundle',
        'import',
        '--from',
        bundlePath,
        '--merge-runtime',
        '--on-conflict',
        'keep-local'
      ],
      { cwd: projectRoot }
    );

    const [feedback, productivity, sessions] = await Promise.all([
      readRetrievalFeedbackEvents({ projectRoot }),
      readProductivityEvents({ projectRoot }),
      listTaskSessions({ projectRoot })
    ]);
    expect(feedback.map((event) => event.id)).toEqual(['FDB-AAAABBBB', 'FDB-BBBBCCCC']);
    expect(productivity.map((event) => event.id)).toEqual(['PEV-AAAABBBB', 'PEV-BBBBCCCC']);
    expect(sessions.map((session) => session.id)).toEqual(['TSK-AAAABBBB', 'TSK-BBBBCCCC']);
  }, 30_000);

  it('fails merge-runtime when task session ids diverge under fail strategy', async () => {
    const projectRoot = await makeFixtureProject();
    await seedRuntime(projectRoot);

    const bundlePath = path.join(projectRoot, 'bundle-runtime-conflict.json');
    await fs.writeFile(
      bundlePath,
      `${JSON.stringify(
        {
          schema_version: 2,
          generated_at: '2026-02-13T12:00:00.000Z',
          context_units: [],
          goals: [],
          invariants: [],
          decisions: [],
          components: [],
          iterations: [],
          runtime: {
            task_sessions: [
              {
                id: 'TSK-AAAABBBB',
                status: 'completed',
                task: 'Incoming conflicting task',
                strategy: 'adaptive-v1',
                created_at: '2026-02-13T10:00:00.000Z',
                updated_at: '2026-02-13T10:30:00.000Z',
                started_on: '2026-02-13',
                completed_on: '2026-02-13',
                outcome_success: true,
                active_goal_ids: ['GOAL-001'],
                context_package_ids: ['CTX-001'],
                checkpoint_history: [],
                decision_ids: [],
                context_ids: []
              }
            ]
          }
        },
        null,
        2
      )}\n`,
      'utf8'
    );

    const failed = await runCad(
      ['bundle', 'import', '--from', bundlePath, '--merge-runtime'],
      { cwd: projectRoot, expectFailure: true }
    );
    expect(failed.stderr).toContain('Runtime conflicts detected');
    expect(failed.stderr).toContain('task_sessions');
  }, 30_000);
});
