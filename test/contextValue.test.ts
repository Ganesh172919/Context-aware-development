import { describe, expect, it } from 'vitest';
import type { ParsedContextUnit } from '../src/context-engine/io.js';
import type { RetrievalFeedbackEvent } from '../src/runtime/feedbackStore.js';
import {
  buildContextPortfolioReport,
  computeContextValueScores
} from '../src/context-engine/contextValue.js';

function makeUnit(options: {
  id: string;
  statement: string;
  reviewed: string;
  reviewIntervalDays: number;
}): ParsedContextUnit {
  return {
    id: options.id,
    type: 'decision',
    scope: {
      level: 'system',
      components: ['COMP-001'],
      applies_to: ['context_retrieval'],
      temporal: 'always'
    },
    statement: options.statement,
    rationale: `Rationale for ${options.id}`,
    source: { origin: 'repository', references: ['README.md'] },
    evidence: { kind: 'paraphrase', details: 'fixture' },
    validity: {
      state: 'confirmed',
      reviewed: options.reviewed,
      review_interval_days: options.reviewIntervalDays
    },
    confidence: 'medium',
    tags: ['fixture'],
    related: [],
    last_reviewed: options.reviewed,
    __meta: {
      file: `Context/units/${options.id}.md`,
      docIndex: 0
    }
  };
}

describe('context value scoring', () => {
  it('computes deterministic per-unit value scores', () => {
    const units = [
      makeUnit({
        id: 'CTX-001',
        statement: 'Primary canonical context',
        reviewed: '2026-02-10',
        reviewIntervalDays: 90
      }),
      makeUnit({
        id: 'CTX-002',
        statement: 'Secondary maintenance-heavy context',
        reviewed: '2025-12-01',
        reviewIntervalDays: 30
      })
    ];
    const feedbackEvents: RetrievalFeedbackEvent[] = [
      {
        id: 'FDB-AAAABBBB',
        recorded_at: '2026-02-10T10:00:00.000Z',
        task: 'fixture one',
        accepted_ids: ['CTX-001'],
        rejected_ids: [],
        strategy: 'hybrid-v2'
      },
      {
        id: 'FDB-CCCCDDDD',
        recorded_at: '2026-02-11T10:00:00.000Z',
        task: 'fixture two',
        accepted_ids: ['CTX-001'],
        rejected_ids: ['CTX-002'],
        strategy: 'hybrid-v2'
      }
    ];

    const report = computeContextValueScores({
      units,
      feedbackEvents,
      activeGoals: [{ id: 'GOAL-001', related_context: ['CTX-002'] }],
      today: '2026-02-12'
    });

    expect(report.scored_units.map((entry) => entry.id)).toEqual(['CTX-001', 'CTX-002']);
    expect(report.scored_units[0]?.value_score).toBe(100);
    expect(report.scored_units[1]?.breakdown.active_goal_links).toBe(1);
    expect(report.scored_units[1]?.breakdown.days_overdue).toBeGreaterThan(0);
  });

  it('builds portfolio summaries including maintenance candidates', () => {
    const units = [
      makeUnit({
        id: 'CTX-001',
        statement: 'Primary canonical context',
        reviewed: '2026-02-10',
        reviewIntervalDays: 90
      }),
      makeUnit({
        id: 'CTX-002',
        statement: 'Secondary maintenance-heavy context',
        reviewed: '2025-12-01',
        reviewIntervalDays: 30
      })
    ];
    const feedbackEvents: RetrievalFeedbackEvent[] = [
      {
        id: 'FDB-AAAABBBB',
        recorded_at: '2026-02-10T10:00:00.000Z',
        task: 'fixture one',
        accepted_ids: ['CTX-001'],
        rejected_ids: [],
        strategy: 'hybrid-v2'
      }
    ];

    const report = buildContextPortfolioReport({
      units,
      feedbackEvents,
      activeGoals: [{ id: 'GOAL-001', related_context: ['CTX-002'] }],
      today: '2026-02-12',
      topN: 5
    });

    expect(report.summary.total_units).toBe(2);
    expect(report.top_value_units[0]?.id).toBe('CTX-001');
    expect(report.low_value_high_maintenance.some((entry) => entry.id === 'CTX-002')).toBe(true);
    expect(report.review_backlog.by_type.decision?.overdue ?? 0).toBeGreaterThan(0);
  });
});
