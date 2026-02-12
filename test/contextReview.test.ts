import { describe, expect, it } from 'vitest';
import type { ParsedContextUnit } from '../src/context-engine/io.js';
import {
  applyContextReviewMark,
  computeContextReview
} from '../src/context-engine/contextReview.js';

function makeUnit(options: {
  id: string;
  reviewed: string;
  reviewIntervalDays: number;
  lastReviewed?: string;
  state?: ParsedContextUnit['validity']['state'];
  type?: ParsedContextUnit['type'];
  scopeLevel?: ParsedContextUnit['scope']['level'];
}): ParsedContextUnit {
  return {
    id: options.id,
    type: options.type ?? 'decision',
    scope: {
      level: options.scopeLevel ?? 'system',
      components: ['COMP-001'],
      applies_to: ['context_retrieval'],
      temporal: 'always'
    },
    statement: `Statement for ${options.id}`,
    rationale: `Rationale for ${options.id}`,
    source: {
      origin: 'repository',
      references: ['README.md']
    },
    evidence: {
      kind: 'paraphrase',
      details: 'test fixture'
    },
    validity: {
      state: options.state ?? 'confirmed',
      reviewed: options.reviewed,
      review_interval_days: options.reviewIntervalDays
    },
    confidence: 'medium',
    tags: ['fixture'],
    related: [],
    last_reviewed: options.lastReviewed ?? options.reviewed,
    __meta: {
      file: `Context/units/${options.id}.md`,
      docIndex: 0
    }
  };
}

describe('context review lifecycle logic', () => {
  it('computes due buckets and deterministic ordering', () => {
    const units: ParsedContextUnit[] = [
      makeUnit({
        id: 'CTX-003',
        reviewed: '2026-01-01',
        reviewIntervalDays: 10,
        type: 'constraint',
        scopeLevel: 'domain'
      }),
      makeUnit({
        id: 'CTX-001',
        reviewed: '2026-01-20',
        reviewIntervalDays: 10,
        type: 'decision',
        scopeLevel: 'system'
      }),
      makeUnit({
        id: 'CTX-002',
        reviewed: '2026-02-10',
        reviewIntervalDays: 5,
        type: 'invariant',
        scopeLevel: 'module'
      }),
      makeUnit({
        id: 'CTX-004',
        reviewed: '2026-02-12',
        reviewIntervalDays: 30,
        type: 'principle',
        scopeLevel: 'component'
      }),
      makeUnit({
        id: 'CTX-005',
        reviewed: '2026-01-01',
        reviewIntervalDays: 7,
        state: 'deprecated'
      })
    ];

    const report = computeContextReview(units, { today: '2026-02-12' });
    expect(report.due.map((entry) => entry.id)).toEqual(['CTX-003', 'CTX-001']);
    expect(report.summary.total).toBe(4);
    expect(report.summary.overdue).toBe(2);
    expect(report.summary.due_soon).toBe(1);
    expect(report.summary.ok).toBe(1);
    expect(report.summary.by_type.constraint).toBe(1);
    expect(report.summary.by_scope_level.domain).toBe(1);

    const includeDeprecated = computeContextReview(units, {
      today: '2026-02-12',
      includeDeprecated: true
    });
    expect(includeDeprecated.summary.total).toBe(5);
    expect(includeDeprecated.summary.overdue).toBe(3);
  });

  it('applies review mark updates with optional overrides', () => {
    const unit = makeUnit({
      id: 'CTX-777',
      reviewed: '2026-01-01',
      reviewIntervalDays: 30,
      state: 'needs_confirmation'
    });

    const updated = applyContextReviewMark(unit, '2026-02-12', {
      state: 'confirmed',
      reviewIntervalDays: 90
    });

    expect(updated.validity.reviewed).toBe('2026-02-12');
    expect(updated.last_reviewed).toBe('2026-02-12');
    expect(updated.validity.state).toBe('confirmed');
    expect(updated.validity.review_interval_days).toBe(90);
    expect(unit.validity.reviewed).toBe('2026-01-01');
  });
});
