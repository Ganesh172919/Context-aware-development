import { describe, expect, it } from 'vitest';
import { RetrievalEvalSuiteSchema } from '../src/context-engine/evalSchema.js';
import type { ParsedContextUnit } from '../src/context-engine/io.js';
import { tuneRetrievalProfile } from '../src/context-engine/retrievalTuning.js';

function makeUnit(id: string, statement: string, component: string): ParsedContextUnit {
  return {
    id,
    type: 'decision',
    scope: {
      level: 'system',
      components: [component],
      applies_to: ['context_retrieval'],
      temporal: 'always'
    },
    statement,
    rationale: `Rationale for ${id}`,
    source: { origin: 'repository', references: ['README.md'] },
    evidence: { kind: 'paraphrase', details: `Evidence for ${id}` },
    validity: { state: 'confirmed', reviewed: '2026-02-09', review_interval_days: 365 },
    confidence: 'high',
    tags: [],
    related: [],
    last_reviewed: '2026-02-09',
    __meta: { file: `${id}.md`, docIndex: 0 }
  };
}

describe('tuneRetrievalProfile', () => {
  it('is deterministic and uses lexical tie-breaks', () => {
    const suite = RetrievalEvalSuiteSchema.parse({
      version: 1,
      metadata: { name: 'tune-suite' },
      cases: [
        {
          id: 'CASE-1',
          task: 'architecture',
          semsearch_query: 'architecture',
          expected_ids: ['CTX-001'],
          goal_ids: [],
          components: ['COMP-001'],
          tags: ['core']
        }
      ]
    });

    const units = [makeUnit('CTX-001', 'architecture intent', 'COMP-001')];

    const candidates = [
      { name: 'beta', package: { layer: 3 }, semsearch: { dims: 512 } },
      { name: 'alpha', package: { layer: 3 }, semsearch: { dims: 512 } }
    ];

    const first = tuneRetrievalProfile({
      suite,
      units,
      goals: [],
      mode: 'both',
      topK: 5,
      candidates,
      feedbackEvents: [
        {
          id: 'FDB-AAAA0001',
          recorded_at: '2026-02-10T00:00:00.000Z',
          task: 'architecture',
          accepted_ids: ['CTX-001'],
          rejected_ids: []
        }
      ]
    });

    const second = tuneRetrievalProfile({
      suite,
      units,
      goals: [],
      mode: 'both',
      topK: 5,
      candidates,
      feedbackEvents: [
        {
          id: 'FDB-AAAA0001',
          recorded_at: '2026-02-10T00:00:00.000Z',
          task: 'architecture',
          accepted_ids: ['CTX-001'],
          rejected_ids: []
        }
      ]
    });

    expect(first.best.name).toBe('alpha');
    expect(second.best.name).toBe('alpha');
    expect(first.candidates.map((c) => c.name)).toEqual(second.candidates.map((c) => c.name));
    expect(first.best.feedback_alignment).toBeDefined();
    expect(first.recommended_profile.name).toBe(second.recommended_profile.name);
    expect(first.recommended_profile_yaml).toContain('name: alpha');
  });
});
