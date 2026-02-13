/**
 * Tests for retrieval feedback storage + aggregation.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  computeFeedbackAggregateMetrics,
  readRetrievalFeedbackEvents,
  recordRetrievalFeedback
} from '../src/runtime/feedbackStore.js';

const tempDirs: string[] = [];

async function makeTempRoot(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-feedback-'));
  tempDirs.push(root);
  return root;
}

describe('feedbackStore', () => {
  afterEach(async () => {
    while (tempDirs.length > 0) {
      const next = tempDirs.pop();
      if (!next) continue;
      await fs.rm(next, { recursive: true, force: true });
    }
  });

  it('records and aggregates retrieval feedback deterministically', async () => {
    const root = await makeTempRoot();
    const filePath = '.cad/feedback/events.jsonl';

    await recordRetrievalFeedback(
      {
        task: 'Improve retrieval package quality',
        accepted_ids: ['CTX-012', 'CTX-017'],
        rejected_ids: ['CTX-004'],
        profile: 'default',
        strategy: 'legacy'
      },
      { projectRoot: root, filePath }
    );

    await recordRetrievalFeedback(
      {
        task: 'Tune retrieval strategy',
        accepted_ids: ['CTX-015'],
        rejected_ids: [],
        profile: 'adaptive-v1-default',
        strategy: 'adaptive-v1'
      },
      { projectRoot: root, filePath }
    );

    const events = await readRetrievalFeedbackEvents({ projectRoot: root, filePath });
    expect(events.length).toBe(2);

    const metrics = computeFeedbackAggregateMetrics(events);
    expect(metrics.total_events).toBe(2);
    expect(metrics.accepted_total).toBe(3);
    expect(metrics.rejected_total).toBe(1);
    expect(metrics.by_strategy['legacy']).toBe(1);
    expect(metrics.by_strategy['adaptive-v1']).toBe(1);
    expect(metrics.top_accepted[0]?.id).toBe('CTX-012');
  });

  it('rejects invalid overlapping accepted/rejected ids', async () => {
    const root = await makeTempRoot();
    await expect(
      recordRetrievalFeedback(
        {
          task: 'Invalid event',
          accepted_ids: ['CTX-012'],
          rejected_ids: ['CTX-012']
        },
        { projectRoot: root }
      )
    ).rejects.toThrow('overlap');
  });

  it('preserves all events under concurrent writers', async () => {
    const root = await makeTempRoot();
    const total = 24;

    await Promise.all(
      Array.from({ length: total }, (_, index) =>
        recordRetrievalFeedback(
          {
            task: `Concurrent feedback ${index}`,
            accepted_ids: [`CTX-${String(1000 + index).padStart(3, '0')}`],
            rejected_ids: [],
            strategy: index % 2 === 0 ? 'adaptive-v1' : 'hybrid-v2'
          },
          { projectRoot: root }
        )
      )
    );

    const events = await readRetrievalFeedbackEvents({ projectRoot: root });
    expect(events.length).toBe(total);
    expect(new Set(events.map((event) => event.id)).size).toBe(total);

    const sorted = events.slice().sort((left, right) => {
      const byTime = left.recorded_at.localeCompare(right.recorded_at);
      if (byTime !== 0) return byTime;
      return left.id.localeCompare(right.id);
    });
    expect(events).toEqual(sorted);
  });
});
