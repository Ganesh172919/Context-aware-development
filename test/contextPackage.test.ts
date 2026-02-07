import { describe, expect, it } from 'vitest';
import type { ParsedContextUnit } from '../src/context-engine/io.js';
import { buildContextPackage } from '../src/context-engine/retrieval.js';
import { formatContextUnitAsYaml } from '../src/context-engine/serialize.js';

function makeUnit(id: string, overrides?: Partial<ParsedContextUnit>): ParsedContextUnit {
  const base: ParsedContextUnit = {
    id,
    type: 'decision',
    scope: {
      level: 'system',
      components: ['COMP-001'],
      applies_to: ['context_storage'],
      temporal: 'always'
    },
    statement: `Statement for ${id}.`,
    rationale: `Rationale for ${id}.`,
    source: { origin: 'repository', references: ['README.md'] },
    evidence: { kind: 'paraphrase', details: `Evidence for ${id}.` },
    validity: { state: 'confirmed', reviewed: '2026-02-06', review_interval_days: 365 },
    confidence: 'high',
    tags: [],
    related: [],
    last_reviewed: '2026-02-06',
    __meta: { file: `${id}.md`, docIndex: 0 }
  };
  return { ...base, ...overrides };
}

describe('buildContextPackage', () => {
  it('returns layer-1 core context (purpose/principle/definition)', () => {
    const units: ParsedContextUnit[] = [
      makeUnit('CTX-001', {
        type: 'purpose',
        scope: {
          level: 'system',
          components: ['repository'],
          applies_to: ['all_work'],
          temporal: 'always'
        }
      }),
      makeUnit('CTX-002', {
        type: 'decision',
        scope: {
          level: 'system',
          components: ['tooling'],
          applies_to: ['context_storage'],
          temporal: 'always'
        }
      }),
      makeUnit('CTX-003', {
        type: 'principle',
        scope: {
          level: 'system',
          components: ['agent'],
          applies_to: ['all_agent_actions'],
          temporal: 'always'
        }
      })
    ];

    const pkg = buildContextPackage({ units, layer: 1, budgetChars: 10_000, maxUnits: 50 });
    const ids = pkg.units.map((u) => u.unit.id);
    expect(ids).toContain('CTX-001');
    expect(ids).toContain('CTX-003');
    expect(ids).not.toContain('CTX-002');
  });

  it('includes goal related_context and reports missing ids', () => {
    const units: ParsedContextUnit[] = [
      makeUnit('CTX-010', {
        type: 'decision',
        scope: { level: 'system', components: ['COMP-002'], applies_to: ['x'], temporal: 'always' }
      })
    ];

    const pkg = buildContextPackage({
      units,
      layer: 2,
      budgetChars: 10_000,
      maxUnits: 50,
      goals: [{ id: 'GOAL-123', statement: 'Test goal', related_context: ['CTX-010', 'CTX-999'] }]
    });

    expect(pkg.units.map((u) => u.unit.id)).toContain('CTX-010');
    expect(pkg.missing_context_ids).toEqual(['CTX-999']);
  });

  it('anchors retrieval by component ids and task tokens', () => {
    const units: ParsedContextUnit[] = [
      makeUnit('CTX-020', {
        type: 'decision',
        scope: {
          level: 'component',
          components: ['COMP-XYZ'],
          applies_to: ['context_retrieval'],
          temporal: 'always'
        },
        statement: 'Implement context retrieval packaging in cad ctx package.'
      })
    ];

    const pkg = buildContextPackage({
      units,
      layer: 3,
      task: 'Implement retrieval package',
      components: ['COMP-XYZ'],
      budgetChars: 10_000,
      maxUnits: 50
    });

    expect(pkg.units.map((u) => u.unit.id)).toEqual(['CTX-020']);
    const why = pkg.units[0]?.why ?? [];
    expect(why).toContain('component:COMP-XYZ');
    expect(why.some((w) => w.startsWith('task:'))).toBe(true);
  });

  it('respects budgetChars based on YAML size', () => {
    const u1 = makeUnit('CTX-001', {
      type: 'purpose',
      scope: {
        level: 'system',
        components: ['repository'],
        applies_to: ['all_work'],
        temporal: 'always'
      },
      statement: 'A'.repeat(200),
      rationale: 'R'.repeat(200)
    });
    const u2 = makeUnit('CTX-002', {
      type: 'principle',
      scope: {
        level: 'system',
        components: ['agent'],
        applies_to: ['all_agent_actions'],
        temporal: 'always'
      },
      statement: 'B'.repeat(200),
      rationale: 'S'.repeat(200)
    });

    const budget = formatContextUnitAsYaml(u1).length;
    const pkg = buildContextPackage({
      units: [u1, u2],
      layer: 1,
      budgetChars: budget,
      maxUnits: 50
    });

    expect(pkg.units.map((u) => u.unit.id)).toEqual(['CTX-001']);
    expect(pkg.truncated).toBe(true);
    expect(pkg.budget.used).toBeLessThanOrEqual(pkg.budget.chars);
  });
});
