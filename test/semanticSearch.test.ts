/**
 * Tests for deterministic semantic-ish search (feature hashing).
 */
import { describe, expect, it } from 'vitest';
import type { ParsedContextUnit } from '../src/context-engine/io.js';
import { semanticSearchContextUnits } from '../src/context-engine/semanticSearch.js';
import { tokenizeOrdered } from '../src/shared/tokenization.js';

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

function fnv1a32ForReference(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function embedHashedForReference(tokens: string[], dims: number): Float32Array {
  const v = new Float32Array(dims);
  for (const token of tokens) {
    const h = fnv1a32ForReference(token);
    const idx = h % dims;
    const sign = ((h >>> 8) & 1) === 0 ? 1 : -1;
    v[idx] += sign;
  }

  let norm = 0;
  for (let i = 0; i < v.length; i++) {
    const val = v[i];
    norm += val * val;
  }
  norm = Math.sqrt(norm);
  if (norm === 0) return v;
  for (let i = 0; i < v.length; i++) {
    v[i] = v[i] / norm;
  }
  return v;
}

function dotForReference(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < n; i++) sum += a[i] * b[i];
  return sum;
}

function unitToTextForReference(unit: ParsedContextUnit): string {
  return [
    unit.id,
    unit.type,
    unit.scope.level,
    ...unit.scope.components,
    ...unit.scope.applies_to,
    unit.statement,
    unit.rationale,
    ...unit.tags,
    ...unit.related
  ].join('\n');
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

  it('includes diagnostics when enabled', () => {
    const units: ParsedContextUnit[] = [
      ctxUnit({
        id: 'CTX-010',
        statement: 'Hashed semantic search diagnostics for retrieval quality.'
      })
    ];

    const results = semanticSearchContextUnits(units, 'semantic search quality', {
      dims: 1024,
      limit: 3,
      diagnostics: true
    });

    expect(results.length).toBe(1);
    expect(results[0]?.diagnostics?.query_token_count).toBeGreaterThan(0);
    expect(results[0]?.diagnostics?.dims).toBe(1024);
    expect(results[0]?.diagnostics?.raw_score).toBe(results[0]?.score);
    expect(results[0]?.diagnostics?.rank).toBe(1);
  });

  it('matches hyphenated queries against markdown terms', () => {
    const units: ParsedContextUnit[] = [
      ctxUnit({
        id: 'CTX-004',
        statement: 'Use markdown format for context and registry documents.'
      }),
      ctxUnit({
        id: 'CTX-005',
        statement: 'Use JSON reports for machine-readable automation.'
      })
    ];

    const results = semanticSearchContextUnits(units, 'markdown-first guidance', {
      dims: 2048,
      limit: 2
    });

    expect(results[0]?.unit.id).toBe('CTX-004');
  });

  it('matches a reference full-sort implementation for top-k selection', () => {
    const units: ParsedContextUnit[] = [];
    for (let i = 1; i <= 120; i += 1) {
      units.push(
        ctxUnit({
          id: `CTX-${String(i).padStart(3, '0')}`,
          statement: `Synthetic unit ${i}: goal alignment reliability and architecture intent (${i % 7 === 0 ? 'markdown-first' : 'runtime-cache'})`,
          rationale: `Rationale for unit ${i} about retrieval tuning and cache behavior.`,
          tags: [`tag-${i % 9}`, i % 13 === 0 ? 'scale' : 'core'],
          related: i > 1 ? [`CTX-${String(i - 1).padStart(3, '0')}`] : [],
          scope: {
            ...ctxUnit().scope,
            components: [`COMP-${String((i % 5) + 1).padStart(3, '0')}`],
            applies_to: [`workflow-${i % 3}`, 'all_work'],
            level: i % 2 === 0 ? 'module' : 'component'
          },
          validity: {
            state: i % 17 === 0 ? 'deprecated' : 'confirmed',
            reviewed: '2026-02-06',
            review_interval_days: 365
          }
        })
      );
    }

    const query = 'goal alignment reliability';
    const dims = 512;
    const limit = 10;
    const includeDeprecated = false;

    const vectors = new Map<string, Float32Array>();
    for (const unit of units) {
      const tokens = tokenizeOrdered(unitToTextForReference(unit));
      vectors.set(unit.id, embedHashedForReference(tokens, dims));
    }

    const results = semanticSearchContextUnits(units, query, {
      dims,
      limit,
      includeDeprecated,
      embeddingCache: { dims, vectors }
    });

    const eligible = includeDeprecated
      ? units
      : units.filter((unit) => unit.validity.state !== 'deprecated');
    const qVec = embedHashedForReference(tokenizeOrdered(query), dims);

    const referenceIds = eligible
      .map((unit) => ({
        id: unit.id,
        score: dotForReference(qVec, vectors.get(unit.id) ?? new Float32Array(dims))
      }))
      .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
      .slice(0, limit);

    expect(results.map((item) => item.unit.id)).toEqual(referenceIds.map((entry) => entry.id));
    for (let i = 0; i < referenceIds.length; i += 1) {
      expect(results[i]?.score).toBeCloseTo(referenceIds[i]?.score ?? 0, 10);
    }
  });
});
