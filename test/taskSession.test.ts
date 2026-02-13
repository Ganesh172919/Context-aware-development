/**
 * Tests for task session storage + productivity events.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  checkpointTaskSession,
  closeTaskSession,
  getTaskSession,
  listTaskSessions,
  readProductivityEvents,
  recordProductivityEvent,
  startTaskSession,
  toTaskSessionStrategy
} from '../src/runtime/taskSession.js';

const tempDirs: string[] = [];

async function createTempRoot(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-task-session-'));
  tempDirs.push(root);
  return root;
}

describe('task session runtime', () => {
  afterEach(async () => {
    while (tempDirs.length > 0) {
      const next = tempDirs.pop();
      if (!next) continue;
      await fs.rm(next, { recursive: true, force: true });
    }
  });

  it('starts, checkpoints, closes, and lists sessions deterministically', async () => {
    const projectRoot = await createTempRoot();

    const started = await startTaskSession(
      {
        task: 'Improve retrieval workflow',
        strategy: 'adaptive-v1',
        active_goal_ids: ['GOAL-001'],
        context_package_ids: ['CTX-012'],
        plan_summary: {
          family: 'refactor',
          pre_steps: 3,
          action_steps: 1,
          post_steps: 3,
          checklist_items: 9,
          evidence_hooks: 2
        },
        protocol_events: ['invariants_checked', 'success_criteria_defined'],
        notes: 'start note'
      },
      { projectRoot }
    );
    expect(started.id).toMatch(/^TSK-[A-Z0-9]{8}(?:-\d+)?$/);
    expect(started.status).toBe('in_progress');
    expect(started.plan_summary?.family).toBe('refactor');
    expect(started.protocol_events?.map((event) => event.type)).toEqual([
      'invariants_checked',
      'success_criteria_defined'
    ]);

    const checkpointed = await checkpointTaskSession(
      {
        id: started.id,
        suggestion_ids: ['SUG-ABCDEF12'],
        protocol_events: ['changes_executed'],
        note: 'checkpoint'
      },
      { projectRoot }
    );
    expect(checkpointed.checkpoint_history.length).toBe(1);
    expect(checkpointed.checkpoint_history[0]?.suggestion_ids).toEqual(['SUG-ABCDEF12']);
    expect(checkpointed.protocol_events?.some((event) => event.type === 'changes_executed')).toBe(
      true
    );

    const closed = await closeTaskSession(
      {
        id: started.id,
        success: true,
        decision_ids: ['DEC-001'],
        context_ids: ['CTX-001'],
        protocol_events: ['tests_run']
      },
      { projectRoot }
    );
    expect(closed.status).toBe('completed');
    expect(closed.completed_on).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(closed.decision_ids).toEqual(['DEC-001']);
    expect(closed.context_ids).toEqual(['CTX-001']);
    expect(closed.protocol_events?.some((event) => event.type === 'tests_run')).toBe(true);
    expect(closed.protocol_events?.some((event) => event.type === 'session_closed')).toBe(true);

    const fetched = await getTaskSession({ projectRoot, id: started.id });
    expect(fetched?.status).toBe('completed');

    const listed = await listTaskSessions({ projectRoot });
    expect(listed.length).toBe(1);
    expect(listed[0]?.id).toBe(started.id);
  });

  it('records productivity events only when enabled', async () => {
    const projectRoot = await createTempRoot();
    const session = await startTaskSession(
      {
        task: 'Track analytics events',
        strategy: 'legacy'
      },
      { projectRoot }
    );

    const skipped = await recordProductivityEvent(
      {
        type: 'task_start',
        session_id: session.id,
        task: session.task
      },
      { projectRoot, enabled: false }
    );
    expect(skipped).toBeUndefined();

    const recorded = await recordProductivityEvent(
      {
        type: 'task_start',
        session_id: session.id,
        task: session.task,
        command_count: 2
      },
      { projectRoot, enabled: true }
    );
    expect(recorded?.id).toMatch(/^PEV-[A-Z0-9]{8}(?:-\d+)?$/);

    const events = await readProductivityEvents({ projectRoot });
    expect(events.length).toBe(1);
    expect(events[0]?.type).toBe('task_start');
  });

  it('normalizes undefined strategy to adaptive-v1', () => {
    expect(toTaskSessionStrategy(undefined)).toBe('adaptive-v1');
    expect(toTaskSessionStrategy('legacy')).toBe('legacy');
    expect(toTaskSessionStrategy('adaptive-v2')).toBe('adaptive-v2');
  });

  it('keeps checkpoint history intact under concurrent updates', async () => {
    const projectRoot = await createTempRoot();
    const session = await startTaskSession(
      {
        task: 'Concurrent checkpoint workflow',
        strategy: 'hybrid-v2'
      },
      { projectRoot }
    );

    await Promise.all([
      checkpointTaskSession(
        {
          id: session.id,
          suggestion_ids: ['SUG-AAAABBBB'],
          note: 'checkpoint-a'
        },
        { projectRoot }
      ),
      checkpointTaskSession(
        {
          id: session.id,
          suggestion_ids: ['SUG-CCCCDDDD'],
          note: 'checkpoint-b'
        },
        { projectRoot }
      )
    ]);

    const updated = await getTaskSession({ projectRoot, id: session.id });
    expect(updated).toBeDefined();
    expect(updated?.checkpoint_history.length).toBe(2);
    const suggestionIds = updated?.checkpoint_history
      .flatMap((checkpoint) => checkpoint.suggestion_ids)
      .sort((a, b) => a.localeCompare(b));
    expect(suggestionIds).toEqual(['SUG-AAAABBBB', 'SUG-CCCCDDDD']);
  });

  it('preserves productivity events under concurrent writes', async () => {
    const projectRoot = await createTempRoot();
    const session = await startTaskSession(
      {
        task: 'Concurrent analytics writes',
        strategy: 'legacy'
      },
      { projectRoot }
    );

    const total = 20;
    await Promise.all(
      Array.from({ length: total }, (_, index) =>
        recordProductivityEvent(
          {
            type: 'task_checkpoint',
            session_id: session.id,
            task: session.task,
            command_count: index + 1
          },
          { projectRoot, enabled: true }
        )
      )
    );

    const events = await readProductivityEvents({ projectRoot });
    expect(events.length).toBe(total);
    expect(new Set(events.map((event) => event.id)).size).toBe(total);
  });
});
