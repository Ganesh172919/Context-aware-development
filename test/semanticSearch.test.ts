import { describe, expect, it } from 'vitest';
import type { ParsedContextUnit } from '../src/context-engine/io.js';
import { semanticSearchContextUnits } from '../src/context-engine/semanticSearch.js';

function ctxUnit(overrides?: Partial<ParsedContextUnit>): ParsedContextUnit {
  return {
    id: 'CTX-001',
    type: 'principle',
    scope: {
      level: 'system',
      components: ['COMP-001'],
      applies_to: ['all_work'],
      temporal: 'always'
    },
    statement: 'Default statement',
    rationale: 'Default rationale',
    source: { origin: 'repository', references: ['ref'] },
    evidence: { kind: 'paraphrase', details: 'details' },
    validity: { state: 'confirmed', reviewed: '2026-02-06', review_interval_days: 365 },
    confidence: 'high',
    tags: [],
    related: [],
    last_reviewed: '2026-02-06',
    __meta: { file: 'Context/units/CTX-001.md', docIndex: 0 },
    ...overrides
  };
}

describe('semanticSearchContextUnits', () => {
  it('ranks units by vector similarity', () => {
    const units: ParsedContextUnit[] = [
      ctxUnit({
        id: 'CTX-001',
        statement: 'Preserve architectural intent across refactors.',
        rationale: 'Architectural intent prevents accidental violations during evolution.'
      }),
      ctxUnit({
        id: 'CTX-002',
        statement: 'Banana smoothie recipe: blend banana with milk.',
        rationale: 'Tasty and quick.'
      }),
      ctxUnit({
        id: 'CTX-003',
        statement: 'Track goal alignment using explicit goal hierarchies.',
        rationale: 'Goal alignment reduces drift.'
      })
    ];

    const results = semanticSearchContextUnits(units, 'architectural intent', {
      dims: 2048,
      limit: 3
    });
    expect(results[0]?.unit.id).toBe('CTX-001');
  });

  it('excludes deprecated units by default', () => {
    const units: ParsedContextUnit[] = [
      ctxUnit({
        id: 'CTX-001',
        validity: { state: 'deprecated', reviewed: '2026-02-06', review_interval_days: 365 },
        statement: 'Preserve architectural intent across refactors.'
      }),
      ctxUnit({ id: 'CTX-002', statement: 'Architectural intent notes.' })
    ];

    const results = semanticSearchContextUnits(units, 'architectural intent', {
      dims: 2048,
      limit: 5
    });
    expect(results.some((r) => r.unit.id === 'CTX-001')).toBe(false);
  });
});
