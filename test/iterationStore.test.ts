/**
 * Tests for Iteration Store CRUD + index generation.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { IterationStore } from '../src/iteration-memory/iterationStore.js';
import type { IterationDraft } from '../src/iteration-memory/iterationSchema.js';

function sampleIterationDraft(overrides?: Partial<IterationDraft>): IterationDraft {
  return {
    objective: 'Test iteration record',
    status: 'in_progress',
    goals_served: ['GOAL-001'],
    decisions_created: [],
    components_touched: [],
    context_updated: [],
    start_state: {},
    changes: { files: [] },
    timestamps: { started: '2026-02-06' },
    tags: ['test'],
    ...overrides
  };
}

describe('IterationStore', () => {
  it('validates an empty store', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-iters-'));
    const store = new IterationStore({ rootDir: path.join(tmpRoot, 'Iterations') });
    const result = await store.validate();
    expect(result.ok).toBe(true);
  });

  it('adds records, enforces single in_progress, and writes an index', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-iters-'));
    const store = new IterationStore({ rootDir: path.join(tmpRoot, 'Iterations') });

    const first = await store.add(sampleIterationDraft({ id: 'ITER-XXX' }));
    expect(first.id).toBe('ITER-001');

    const second = await store.add(
      sampleIterationDraft({
        id: 'ITER-XXX',
        status: 'completed',
        timestamps: { started: '2026-02-06', completed: '2026-02-06' }
      })
    );
    expect(second.id).toBe('ITER-002');

    const third = await store.add(sampleIterationDraft({ id: 'ITER-XXX' }));
    expect(third.id).toBe('ITER-003');

    const validation = await store.validate();
    expect(validation.ok).toBe(false);
    expect(validation.errors.join('\n')).toContain('Multiple in_progress iterations');

    await store.update(
      'ITER-003',
      sampleIterationDraft({
        status: 'completed',
        timestamps: { started: '2026-02-06', completed: '2026-02-06' }
      })
    );

    const validation2 = await store.validate();
    expect(validation2.ok).toBe(true);

    await store.writeIndex();
    const indexPath = path.join(store.rootDir, 'index.md');
    const index = await fs.readFile(indexPath, 'utf8');
    expect(index).toContain('| ITER-001 |');
    expect(index).toContain('| ITER-003 |');
  });
});
