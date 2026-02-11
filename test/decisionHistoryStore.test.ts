/**
 * Tests for Decision History Store (registry parsing + validation).
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DecisionHistoryStore } from '../src/decision-recorder/decisionHistoryStore.js';
import type { DecisionDraft } from '../src/decision-recorder/decisionSchema.js';

function sampleDecisionDraft(overrides?: Partial<DecisionDraft>): DecisionDraft {
  return {
    title: 'Introduce Goal Tracker + Decision Recorder CLI',
    type: 'architectural',
    status: 'decided',
    decision: {
      statement: 'Extend `cad` with `goal` and `decision` subcommands backed by schema validation.',
      rationale:
        'Makes goals/decisions first-class, queryable, and less error-prone than manual edits.'
    },
    context: {
      situation:
        'After adding Context Store tooling, the next priority is goal/decision infrastructure.',
      constraints: [
        'Must be git-friendly and Markdown-based',
        'Must preserve existing registry formatting'
      ],
      goals_active: ['GOAL-001'],
      system_state: 'Local CLI exists for Context/; registries exist but lack tooling.'
    },
    alternatives: [
      {
        option: 'Manual editing only',
        pros: ['No code'],
        cons: ['Hard to validate', 'Easy to drift'],
        rejection_reason: 'Increases error rate and decreases retrieval reliability.'
      }
    ],
    consequences: {
      expected: ['Goals and decisions become easier to query and validate.'],
      actual: []
    },
    relationships: {
      components_affected: ['cad', 'registries'],
      supersedes: null,
      superseded_by: null,
      related_decisions: ['DEC-004']
    },
    timeline: {
      proposed: '2026-02-06',
      decided: '2026-02-06',
      implemented: '2026-02-06',
      reviewed: null
    },
    metadata: {
      decision_maker: 'project_agent',
      confidence: 'high',
      reversibility: 'moderate',
      tags: ['tooling', 'goals', 'decisions']
    },
    ...overrides
  };
}

describe('DecisionHistoryStore', () => {
  it('validates the repo decision history', async () => {
    const store = new DecisionHistoryStore();
    const result = await store.validate();
    expect(result.ok).toBe(true);
  });

  it('appends a decision to a copied history file', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-decisions-'));
    const historyPath = path.join(tmpRoot, 'decision_history.md');
    await fs.copyFile(
      path.resolve(process.cwd(), 'agent-cognition-research/registries/decision_history.md'),
      historyPath
    );

    const store = new DecisionHistoryStore({ historyPath });
    const before = await store.list();
    const max = before
      .map((d) => Number.parseInt(d.id.split('-')[1] ?? '0', 10))
      .filter((n) => Number.isFinite(n))
      .reduce((acc, n) => Math.max(acc, n), 0);
    const expectedId = `DEC-${String(max + 1).padStart(3, '0')}`;

    const added = await store.add(sampleDecisionDraft({ id: 'DEC-XXX' }));
    expect(added.id).toBe(expectedId);

    const list = await store.list();
    expect(list.some((d) => d.id === expectedId)).toBe(true);
  });
});
