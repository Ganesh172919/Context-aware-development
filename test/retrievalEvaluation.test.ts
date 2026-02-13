/**
 * Tests for retrieval suite evaluation (`cad ctx eval` core logic).
 */
import { describe, expect, it } from 'vitest';
import { evaluateRetrievalSuite } from '../src/context-engine/evaluation.js';
import { RetrievalEvalSuiteSchema } from '../src/context-engine/evalSchema.js';
import type { ParsedContextUnit } from '../src/context-engine/io.js';
import { fitAcceptanceModel } from '../src/cognition/acceptanceModel.js';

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

describe('retrieval evaluation harness', () => {
  it('evaluates package and semsearch over a validated suite', () => {
    const units: ParsedContextUnit[] = [
      makeUnit('CTX-001', 'Architectural intent for module boundaries.', 'COMP-001'),
      makeUnit('CTX-002', 'Banana smoothie recipe and blend steps.', 'COMP-002')
    ];

    const suite = RetrievalEvalSuiteSchema.parse({
      version: 1,
      metadata: { name: 'unit-suite' },
      cases: [
        {
          id: 'EVAL-001',
          task: 'architectural intent module boundaries',
          semsearch_query: 'architectural intent module boundaries',
          goal_ids: [],
          components: ['COMP-001'],
          expected_ids: ['CTX-001']
        },
        {
          id: 'EVAL-002',
          task: 'banana smoothie',
          semsearch_query: 'banana smoothie blend',
          goal_ids: [],
          components: ['COMP-002'],
          expected_ids: ['CTX-002']
        }
      ]
    });

    const report = evaluateRetrievalSuite({
      suite,
      units,
      goals: [
        {
          id: 'GOAL-001',
          statement: 'Test goal',
          related_context: ['CTX-001'],
          status: 'active'
        }
      ],
      mode: 'both',
      topK: 1
    });

    expect(report.package).toBeTruthy();
    expect(report.semsearch).toBeTruthy();
    expect(report.package?.cases.length).toBe(2);
    expect(report.semsearch?.cases.length).toBe(2);
    expect(report.package?.macro.precision_at_k).toBeGreaterThanOrEqual(0);
    expect(report.package?.macro.precision_at_k).toBeLessThanOrEqual(1);
    expect(report.semsearch?.macro.recall_at_k).toBeGreaterThanOrEqual(0);
    expect(report.semsearch?.macro.recall_at_k).toBeLessThanOrEqual(1);
  });

  it('supports package-only mode', () => {
    const units: ParsedContextUnit[] = [
      makeUnit('CTX-010', 'Context package retrieval logic.', 'COMP-010')
    ];
    const suite = RetrievalEvalSuiteSchema.parse({
      version: 1,
      metadata: { name: 'pkg-only' },
      cases: [
        {
          id: 'EVAL-PKG-001',
          task: 'context package retrieval',
          goal_ids: [],
          components: ['COMP-010'],
          expected_ids: ['CTX-010']
        }
      ]
    });

    const report = evaluateRetrievalSuite({
      suite,
      units,
      goals: [],
      mode: 'package',
      topK: 5
    });

    expect(report.package).toBeTruthy();
    expect(report.semsearch).toBeUndefined();
    expect(report.package?.macro.mrr_at_k).toBeGreaterThan(0);
  });

  it('emits per-tag macros and hardest-case diagnostics', () => {
    const units: ParsedContextUnit[] = [
      makeUnit('CTX-101', 'goal alignment package retrieval', 'COMP-101'),
      makeUnit('CTX-102', 'semantic ranking details', 'COMP-102')
    ];
    const suite = RetrievalEvalSuiteSchema.parse({
      version: 1,
      metadata: { name: 'tagged-suite' },
      cases: [
        {
          id: 'EVAL-TAG-001',
          task: 'goal alignment package retrieval',
          semsearch_query: 'goal alignment package retrieval',
          goal_ids: [],
          components: ['COMP-101'],
          expected_ids: ['CTX-101'],
          tags: ['core', 'package'],
          family: 'retrieval',
          difficulty: 'easy'
        },
        {
          id: 'EVAL-TAG-002',
          task: 'nonexistent query term',
          semsearch_query: 'nonexistent query term',
          goal_ids: [],
          components: [],
          expected_ids: ['CTX-999'],
          tags: ['hard'],
          family: 'negative',
          difficulty: 'hard'
        }
      ]
    });

    const report = evaluateRetrievalSuite({
      suite,
      units,
      goals: [],
      mode: 'both',
      topK: 5
    });

    expect(report.package?.per_tag_macro?.core?.case_count).toBe(1);
    expect(report.package?.hardest_cases?.length).toBeGreaterThan(0);
    expect(report.package?.zero_hit_case_ids).toContain('EVAL-TAG-002');
    expect(report.semsearch?.hardest_cases?.[0]?.case_id).toBeDefined();
  });

  it('retrieves suggestion workflow context for productivity case PROD-002', () => {
    const units: ParsedContextUnit[] = [
      makeUnit(
        'CTX-018',
        'Suggestion flow captures missing context after edits via git diff and explicit apply or dismiss lifecycle.',
        'COMP-003'
      ),
      makeUnit('CTX-001', 'General project purpose context.', 'COMP-001')
    ];

    const suite = RetrievalEvalSuiteSchema.parse({
      version: 1,
      metadata: { name: 'productivity-regression' },
      cases: [
        {
          id: 'PROD-002',
          task: 'Understand suggestion flow to capture missing context after edits.',
          semsearch_query: 'context suggestion batch from git diff',
          expected_ids: ['CTX-018'],
          tags: ['workflow', 'suggestion'],
          family: 'setup',
          difficulty: 'medium'
        }
      ]
    });

    const report = evaluateRetrievalSuite({
      suite,
      units,
      goals: [],
      mode: 'both',
      topK: 5
    });

    expect(report.package?.cases[0]?.hits).toContain('CTX-018');
    expect(report.semsearch?.cases[0]?.hits).toContain('CTX-018');
  });

  it('includes optional package_run metadata for adaptive-v2 runs', () => {
    const units: ParsedContextUnit[] = [
      makeUnit('CTX-201', 'Adaptive-v2 context for acceptance priors.', 'COMP-201'),
      makeUnit('CTX-202', 'Secondary context item.', 'COMP-202')
    ];
    const suite = RetrievalEvalSuiteSchema.parse({
      version: 1,
      metadata: { name: 'adaptive-v2-metadata' },
      cases: [
        {
          id: 'EVAL-ADAPT-001',
          task: 'adaptive acceptance priors',
          goal_ids: [],
          components: ['COMP-201'],
          expected_ids: ['CTX-201']
        }
      ]
    });
    const acceptanceModel = fitAcceptanceModel(
      [{ id: 'FDB-TEST-001', accepted_ids: ['CTX-201'], rejected_ids: ['CTX-202'] }],
      units.map((unit) => ({
        id: unit.id,
        type: unit.type,
        components: unit.scope.components.map((component) => component.trim().toLowerCase()),
        tags: unit.tags.map((tag) => tag.trim().toLowerCase())
      })),
      { generatedAt: '2026-02-13T00:00:00.000Z' }
    );

    const report = evaluateRetrievalSuite({
      suite,
      units,
      goals: [],
      mode: 'package',
      topK: 5,
      packageOptions: {
        strategy: 'adaptive-v2',
        acceptanceModel,
        acceptanceWeight: 120
      },
      packageRunMetadata: {
        requested_strategy: 'adaptive-v2',
        effective_strategy: 'adaptive-v2',
        feedback_file: 'docs/eval/fixtures/feedback/events.sample.jsonl',
        feedback_events: 1,
        feedback_model_applied: true,
        acceptance_weight: 120
      }
    });

    expect(report.package_run).toBeTruthy();
    expect(report.package_run?.requested_strategy).toBe('adaptive-v2');
    expect(report.package_run?.effective_strategy).toBe('adaptive-v2');
    expect(report.package_run?.feedback_model_applied).toBe(true);
    expect(report.package_run?.acceptance_weight).toBe(120);
  });
});
