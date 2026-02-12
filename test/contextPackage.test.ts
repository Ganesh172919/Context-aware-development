/**
 * Tests for context package retrieval (`buildContextPackage`).
 *
 * Covers scoring, budgets, truncation behavior, and deterministic ordering.
 */
import { describe, expect, it } from 'vitest';
import type { ParsedContextUnit } from '../src/context-engine/io.js';
import type { ComponentEntry } from '../src/component-registry/componentSchema.js';
import {
  buildContextPackage,
  DEFAULT_HYBRID_V2_SETTINGS,
  DEFAULT_RETRIEVAL_DEFAULTS,
  DEFAULT_RETRIEVAL_WEIGHTS,
  LEGACY_RETRIEVAL_WEIGHTS,
  precomputeRetrievalCorpusCaches
} from '../src/context-engine/retrieval.js';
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
    expect(pkg.diagnostics).toBeUndefined();
    expect(pkg.units.every((u) => u.score_breakdown === undefined)).toBe(true);
  });

  it('uses tuned defaults equivalent to explicit hybrid-v2 defaults', () => {
    const units: ParsedContextUnit[] = [
      makeUnit('CTX-500', {
        type: 'purpose',
        scope: {
          level: 'system',
          components: ['repository'],
          applies_to: ['all_work'],
          temporal: 'always'
        }
      }),
      makeUnit('CTX-501', {
        type: 'decision',
        scope: {
          level: 'system',
          components: ['COMP-501'],
          applies_to: ['context_retrieval'],
          temporal: 'always'
        },
        statement: 'retrieval profile tuning workflow guidance'
      })
    ];

    const byDefault = buildContextPackage({ units, task: 'retrieval profile tuning' });
    const explicit = buildContextPackage({
      units,
      task: 'retrieval profile tuning',
      layer: DEFAULT_RETRIEVAL_DEFAULTS.layer,
      budgetChars: DEFAULT_RETRIEVAL_DEFAULTS.budgetChars,
      maxUnits: DEFAULT_RETRIEVAL_DEFAULTS.maxUnits,
      strategy: DEFAULT_RETRIEVAL_DEFAULTS.strategy,
      weights: DEFAULT_RETRIEVAL_WEIGHTS,
      hybridV2: DEFAULT_HYBRID_V2_SETTINGS
    });

    expect(byDefault.strategy).toBe('hybrid-v2');
    expect(byDefault.units.map((u) => u.unit.id)).toEqual(explicit.units.map((u) => u.unit.id));
    expect(byDefault.budget.chars).toBe(DEFAULT_RETRIEVAL_DEFAULTS.budgetChars);
  });

  it('keeps legacy retrieval behavior available through explicit strategy and weights', () => {
    const units: ParsedContextUnit[] = [
      makeUnit('CTX-510', {
        type: 'purpose',
        scope: {
          level: 'system',
          components: ['repository'],
          applies_to: ['all_work'],
          temporal: 'always'
        }
      }),
      makeUnit('CTX-511', {
        type: 'decision',
        scope: {
          level: 'system',
          components: ['COMP-511'],
          applies_to: ['context_retrieval'],
          temporal: 'always'
        },
        statement: 'retrieval profile tuning workflow guidance'
      })
    ];

    const legacy = buildContextPackage({
      units,
      task: 'retrieval profile tuning',
      layer: 3,
      budgetChars: 4000,
      maxUnits: 20,
      strategy: 'legacy',
      weights: LEGACY_RETRIEVAL_WEIGHTS
    });

    expect(legacy.strategy).toBe('legacy');
    expect(legacy.budget.chars).toBe(4000);
    expect(legacy.units[0]?.unit.id).toBe('CTX-510');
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

  it('supports additive weight overrides without mutating retrieval internals', () => {
    const units: ParsedContextUnit[] = [
      makeUnit('CTX-100', {
        type: 'purpose',
        scope: {
          level: 'system',
          components: ['repository'],
          applies_to: ['all_work'],
          temporal: 'always'
        },
        statement: 'General project purpose statement'
      }),
      makeUnit('CTX-101', {
        type: 'decision',
        scope: {
          level: 'system',
          components: ['COMP-XYZ'],
          applies_to: ['context_retrieval'],
          temporal: 'always'
        },
        statement: 'retrieval retrieval retrieval package tuning'
      })
    ];

    const baseline = buildContextPackage({
      units,
      task: 'retrieval package',
      layer: 3,
      budgetChars: 10_000,
      maxUnits: 10
    });
    expect(baseline.units[0]?.unit.id).toBe('CTX-101');

    const tuned = buildContextPackage({
      units,
      task: 'retrieval package',
      layer: 3,
      budgetChars: 10_000,
      maxUnits: 10,
      weights: { core_type: 260, core_applies: 160, task_token: 0 }
    });
    expect(tuned.units[0]?.unit.id).toBe('CTX-100');
  });

  it('supports hybrid-v2 strategy with lexical rarity boosts', () => {
    const units: ParsedContextUnit[] = [
      makeUnit('CTX-300', {
        type: 'decision',
        statement: 'alpha guidance for package tuning',
        scope: {
          level: 'system',
          components: ['COMP-300'],
          applies_to: ['context_retrieval'],
          temporal: 'always'
        }
      }),
      makeUnit('CTX-301', {
        type: 'decision',
        statement: 'beta guidance for package tuning',
        scope: {
          level: 'system',
          components: ['COMP-301'],
          applies_to: ['context_retrieval'],
          temporal: 'always'
        }
      }),
      makeUnit('CTX-302', {
        type: 'decision',
        statement: 'alpha additional note',
        scope: {
          level: 'system',
          components: ['COMP-302'],
          applies_to: ['context_retrieval'],
          temporal: 'always'
        }
      })
    ];

    const legacy = buildContextPackage({
      units,
      task: 'alpha beta',
      layer: 3,
      strategy: 'legacy',
      diagnostics: true,
      budgetChars: 10_000,
      maxUnits: 10
    });
    expect(legacy.units[0]?.unit.id).toBe('CTX-300');

    const hybrid = buildContextPackage({
      units,
      task: 'alpha beta',
      layer: 3,
      strategy: 'hybrid-v2',
      diagnostics: true,
      budgetChars: 10_000,
      maxUnits: 10
    });
    expect(hybrid.units[0]?.unit.id).toBe('CTX-301');
    expect(hybrid.diagnostics?.strategy).toBe('hybrid-v2');
    expect(
      hybrid.units[0]?.score_breakdown?.some((item) =>
        item.reason.startsWith('hybrid:lexical_rarity')
      )
    ).toBe(true);
  });

  it('supports adaptive-v1 strategy with deterministic explain output', () => {
    const units: ParsedContextUnit[] = [
      makeUnit('CTX-400', {
        type: 'decision',
        statement: 'SDK provider runtime integration for task session workflows',
        scope: {
          level: 'system',
          components: ['COMP-012'],
          applies_to: ['context_retrieval'],
          temporal: 'always'
        }
      }),
      makeUnit('CTX-401', {
        type: 'purpose',
        statement: 'General repository purpose context'
      }),
      makeUnit('CTX-402', {
        type: 'decision',
        statement: 'VS Code extension command wrappers and editor tooling',
        scope: {
          level: 'system',
          components: ['COMP-009'],
          applies_to: ['context_retrieval'],
          temporal: 'always'
        }
      })
    ];
    const componentCatalog: ComponentEntry[] = [
      {
        id: 'COMP-009',
        name: 'VS Code Extension',
        type: 'editor/extension',
        status: 'active',
        stability: 'alpha',
        location: { path: '/context-ide/vscode/', module: 'editor' },
        purpose: {
          description: 'Editor command surface and integration hooks.',
          intent: 'Expose ContextOS workflows in VS Code.'
        },
        interfaces: { provides: [], requires: [] },
        relationships: { dependencies: [], dependents: [], related: [] },
        history: {
          created: '2026-02-11',
          created_by: 'DEC-009',
          last_modified: '2026-02-11',
          modification_count: 1
        },
        metadata: { tags: ['extension', 'editor'], owner: 'editor', notes: 'test fixture' }
      },
      {
        id: 'COMP-012',
        name: 'SDK Provider Runtime',
        type: 'runtime/sdk',
        status: 'active',
        stability: 'alpha',
        location: { path: '/src/cad-sdk/', module: 'runtime' },
        purpose: {
          description: 'Programmatic runtime provider for SDK integrations.',
          intent: 'Support deterministic package retrieval from code.'
        },
        interfaces: { provides: [], requires: [] },
        relationships: { dependencies: [], dependents: [], related: [] },
        history: {
          created: '2026-02-11',
          created_by: 'DEC-012',
          last_modified: '2026-02-11',
          modification_count: 1
        },
        metadata: { tags: ['sdk', 'provider', 'runtime'], owner: 'sdk', notes: 'test fixture' }
      }
    ];

    const pkg = buildContextPackage({
      units,
      task: 'Improve sdk provider runtime integration for task session workflow',
      layer: 2,
      strategy: 'adaptive-v1',
      diagnostics: true,
      explain: true,
      componentCatalog,
      budgetChars: 10_000,
      maxUnits: 10
    });

    expect(pkg.strategy).toBe('adaptive-v1');
    expect(pkg.components).toContain('COMP-012');
    expect(pkg.units[0]?.unit.id).toBe('CTX-400');
    expect(pkg.units[0]?.why.some((reason) => reason.startsWith('adaptive:component_infer:'))).toBe(
      true
    );

    expect(pkg.diagnostics?.adaptive_v1?.task_family).toBe('sdk');
    expect(pkg.explanation?.layer).toBe(4);
    expect(pkg.explanation?.adaptive_v1?.task_family).toBe('sdk');
    expect(pkg.explanation?.selected_units[0]?.contributions.length).toBeGreaterThan(0);
    expect(
      pkg.explanation?.selected_units[0]?.contributions.some(
        (contribution) => typeof contribution.normalized === 'number'
      )
    ).toBe(true);
  });

  it('applies canonical token matching and phrase-aware boosts deterministically', () => {
    const units: ParsedContextUnit[] = [
      makeUnit('CTX-600', {
        statement: 'Profile tuning guidance for retrieval package quality',
        scope: {
          level: 'system',
          components: ['COMP-600'],
          applies_to: ['context_retrieval'],
          temporal: 'always'
        }
      }),
      makeUnit('CTX-601', {
        statement: 'Tuning profile retrieval guidance package quality',
        scope: {
          level: 'system',
          components: ['COMP-601'],
          applies_to: ['context_retrieval'],
          temporal: 'always'
        }
      })
    ];

    const first = buildContextPackage({
      units,
      task: 'Tune retrieval profiles for package quality',
      diagnostics: true
    });
    const second = buildContextPackage({
      units,
      task: 'Tune retrieval profiles for package quality',
      diagnostics: true
    });

    expect(first.units.map((u) => u.unit.id)).toEqual(second.units.map((u) => u.unit.id));
    expect(first.units[0]?.unit.id).toBe('CTX-600');
    expect(
      first.units[0]?.score_breakdown?.some((entry) => entry.reason.startsWith('task_phrase:'))
    ).toBe(true);
  });

  it('matches hyphenated query tokens against markdown context terms', () => {
    const units: ParsedContextUnit[] = [
      makeUnit('CTX-004', {
        statement: 'Use markdown format for context and registry documents.',
        scope: {
          level: 'system',
          components: ['COMP-004'],
          applies_to: ['all_documents'],
          temporal: 'always'
        }
      }),
      makeUnit('CTX-099', {
        statement: 'Use JSON output for machine-oriented tooling integrations.',
        scope: {
          level: 'system',
          components: ['COMP-099'],
          applies_to: ['cli_output'],
          temporal: 'always'
        }
      })
    ];

    const pkg = buildContextPackage({
      units,
      task: 'Find markdown-first guidance for registry updates',
      diagnostics: true
    });

    expect(pkg.units[0]?.unit.id).toBe('CTX-004');
    expect(
      pkg.units[0]?.score_breakdown?.some(
        (entry) =>
          entry.reason.includes('markdown') || entry.reason.includes('markdown-first')
      )
    ).toBe(true);
  });

  it('down-weights generic core-only candidates when strong anchors exist', () => {
    const units: ParsedContextUnit[] = [
      makeUnit('CTX-700', {
        type: 'purpose',
        scope: {
          level: 'system',
          components: ['repository'],
          applies_to: ['all_work'],
          temporal: 'always'
        }
      }),
      makeUnit('CTX-701', {
        type: 'decision',
        statement: 'bundle import conflict handoff workflow details',
        scope: {
          level: 'system',
          components: ['COMP-701'],
          applies_to: ['context_retrieval'],
          temporal: 'always'
        }
      })
    ];

    const pkg = buildContextPackage({
      units,
      task: 'bundle import handoff conflict',
      diagnostics: true
    });

    expect(pkg.units[0]?.unit.id).toBe('CTX-701');
    const coreEntry = pkg.units.find((entry) => entry.unit.id === 'CTX-700');
    expect(
      coreEntry?.score_breakdown?.some((entry) => entry.reason === 'penalty:generic_core')
    ).toBe(true);
  });

  it('emits diagnostics with score breakdown and exclusion reasons', () => {
    const units: ParsedContextUnit[] = [
      makeUnit('CTX-200', {
        type: 'purpose',
        scope: {
          level: 'system',
          components: ['repository'],
          applies_to: ['all_work'],
          temporal: 'always'
        }
      }),
      makeUnit('CTX-201', {
        type: 'principle',
        scope: {
          level: 'system',
          components: ['agent'],
          applies_to: ['all_agent_actions'],
          temporal: 'always'
        },
        statement: 'B'.repeat(2000),
        rationale: 'R'.repeat(2000)
      }),
      makeUnit('CTX-202', {
        type: 'decision',
        statement: 'task token alpha beta',
        scope: {
          level: 'system',
          components: ['COMP-202'],
          applies_to: ['context_retrieval'],
          temporal: 'always'
        }
      }),
      makeUnit('CTX-203', {
        type: 'decision',
        statement: 'task token alpha',
        scope: {
          level: 'system',
          components: ['COMP-203'],
          applies_to: ['context_retrieval'],
          temporal: 'always'
        }
      }),
      makeUnit('CTX-204', {
        type: 'decision',
        statement: 'Deployment rollout checklist for release channels',
        scope: {
          level: 'system',
          components: ['COMP-204'],
          applies_to: ['context_storage'],
          temporal: 'always'
        }
      }),
      makeUnit('CTX-205', {
        type: 'principle',
        validity: { state: 'deprecated', reviewed: '2026-02-06', review_interval_days: 365 },
        scope: {
          level: 'system',
          components: ['agent'],
          applies_to: ['all_agent_actions'],
          temporal: 'always'
        }
      })
    ];

    const pkg = buildContextPackage({
      units,
      task: 'task token alpha',
      layer: 3,
      budgetChars: 800,
      maxUnits: 2,
      diagnostics: true
    });

    expect(pkg.diagnostics).toBeTruthy();
    expect(pkg.units.length).toBeGreaterThan(0);
    expect(pkg.units[0]?.score_breakdown?.length).toBeGreaterThan(0);
    const exclusions = pkg.diagnostics?.exclusions ?? [];
    expect(exclusions.some((item) => item.reason === 'budget')).toBe(true);
    expect(exclusions.some((item) => item.reason === 'not_matched')).toBe(true);
    expect(exclusions.some((item) => item.reason === 'deprecated')).toBe(true);
  });

  it('keeps package outputs identical with index-assisted candidate scoring', () => {
    const units: ParsedContextUnit[] = [
      makeUnit('CTX-800', {
        type: 'purpose',
        scope: {
          level: 'system',
          components: ['repository'],
          applies_to: ['all_work'],
          temporal: 'always'
        }
      }),
      makeUnit('CTX-801', {
        type: 'decision',
        statement: 'Bundle import conflict resolution strategy with deterministic diffs',
        scope: {
          level: 'system',
          components: ['COMP-801'],
          applies_to: ['context_retrieval'],
          temporal: 'always'
        },
        related: ['CTX-800']
      }),
      makeUnit('CTX-802', {
        type: 'principle',
        statement: 'Prefer deterministic machine-readable reports for automation',
        scope: {
          level: 'system',
          components: ['COMP-802'],
          applies_to: ['all_agent_actions'],
          temporal: 'always'
        }
      }),
      makeUnit('CTX-803', {
        type: 'decision',
        statement: 'Scale benchmark regression gates should fail fast on p95 drift',
        scope: {
          level: 'system',
          components: ['COMP-803'],
          applies_to: ['context_retrieval'],
          temporal: 'always'
        },
        related: ['CTX-802']
      })
    ];

    const goals = [
      {
        id: 'GOAL-800',
        statement: 'Ship robust bundle import automation',
        related_context: ['CTX-801', 'CTX-802']
      }
    ];

    const scanAll = buildContextPackage({
      units,
      task: 'bundle import conflict resolution with deterministic report output',
      goals,
      components: ['COMP-801'],
      layer: 4,
      budgetChars: 10_000,
      maxUnits: 10,
      strategy: 'hybrid-v2',
      diagnostics: true,
      explain: true
    });

    const caches = precomputeRetrievalCorpusCaches(units);
    const indexed = buildContextPackage({
      units,
      task: 'bundle import conflict resolution with deterministic report output',
      goals,
      components: ['COMP-801'],
      layer: 4,
      budgetChars: 10_000,
      maxUnits: 10,
      strategy: 'hybrid-v2',
      diagnostics: true,
      explain: true,
      haystackCache: caches.haystackCache,
      tokenDocumentFrequency: caches.token_df,
      relatedGraph: caches.related_graph,
      costCharsById: caches.cost_chars_by_id,
      corpusIndex: caches.index
    });

    expect(indexed).toEqual(scanAll);
  });
});
