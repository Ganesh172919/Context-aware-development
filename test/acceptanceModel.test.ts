import { describe, expect, it } from 'vitest';
import {
  fitAcceptanceModel,
  scoreAcceptancePrior,
  type AcceptanceFeedbackEvent
} from '../src/cognition/acceptanceModel.js';
import { buildContextPackage } from '../src/context-engine/retrieval.js';
import type { ParsedContextUnit } from '../src/context-engine/io.js';

function makeUnit(id: string, component: string): ParsedContextUnit {
  return {
    id,
    type: 'decision',
    scope: {
      level: 'component',
      components: [component],
      applies_to: ['context_retrieval'],
      temporal: 'always'
    },
    statement: 'Improve retrieval diagnostics for goal alignment checks.',
    rationale: 'Anchor deterministic package behavior for tests.',
    source: { origin: 'repository', references: ['README.md'] },
    evidence: { kind: 'paraphrase', details: 'Synthetic fixture for adaptive-v2 testing.' },
    validity: { state: 'confirmed', reviewed: '2026-02-13', review_interval_days: 30 },
    confidence: 'high',
    tags: ['retrieval', component.toLowerCase()],
    related: [],
    last_reviewed: '2026-02-13',
    __meta: { file: `${id}.md`, docIndex: 0 }
  };
}

describe('acceptance model', () => {
  it('fits deterministically and scores priors', () => {
    const events: AcceptanceFeedbackEvent[] = [
      { id: 'FDB-AAAABBBB', accepted_ids: ['CTX-001'], rejected_ids: ['CTX-002'] },
      { id: 'FDB-AAAABBBC', accepted_ids: ['CTX-001'], rejected_ids: [] },
      { id: 'FDB-AAAABBBD', accepted_ids: [], rejected_ids: ['CTX-002'] }
    ];
    const units = [
      { id: 'CTX-001', type: 'decision', components: ['comp-a'], tags: ['retrieval'] },
      { id: 'CTX-002', type: 'decision', components: ['comp-b'], tags: ['retrieval'] }
    ];

    const first = fitAcceptanceModel(events, units, {
      generatedAt: '2026-02-13T00:00:00.000Z'
    });
    const second = fitAcceptanceModel(events, units, {
      generatedAt: '2026-02-13T00:00:00.000Z'
    });
    expect(first).toEqual(second);

    const favored = scoreAcceptancePrior(first, {
      unitId: 'CTX-001',
      unitType: 'decision',
      components: ['comp-a'],
      tags: ['retrieval']
    });
    const disfavored = scoreAcceptancePrior(first, {
      unitId: 'CTX-002',
      unitType: 'decision',
      components: ['comp-b'],
      tags: ['retrieval']
    });
    expect(favored.score).toBeGreaterThan(disfavored.score);
  });

  it('improves ranking when adaptive-v2 uses a fitted model', () => {
    const units = [makeUnit('CTX-001', 'COMP-A'), makeUnit('CTX-002', 'COMP-B')];
    const model = fitAcceptanceModel(
      [
        { id: 'FDB-1', accepted_ids: ['CTX-001'], rejected_ids: ['CTX-002'] },
        { id: 'FDB-2', accepted_ids: ['CTX-001'], rejected_ids: ['CTX-002'] },
        { id: 'FDB-3', accepted_ids: ['CTX-001'], rejected_ids: [] }
      ],
      units.map((unit) => ({
        id: unit.id,
        type: unit.type,
        components: unit.scope.components.map((component) => component.toLowerCase()),
        tags: unit.tags.map((tag) => tag.toLowerCase())
      })),
      { generatedAt: '2026-02-13T00:00:00.000Z' }
    );

    const pkg = buildContextPackage({
      units,
      task: 'improve retrieval diagnostics goal alignment',
      strategy: 'adaptive-v2',
      layer: 3,
      diagnostics: true,
      acceptanceModel: model
    });
    expect(pkg.units[0]?.unit.id).toBe('CTX-001');
    const firstBreakdown = pkg.units[0]?.score_breakdown?.map((item) => item.reason) ?? [];
    expect(firstBreakdown.some((reason) => reason.startsWith('feedback:'))).toBe(true);
  });
});
