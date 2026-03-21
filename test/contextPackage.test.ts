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

  it('supports token-first budgets while preserving char budget metadata', () => {
    const u1 = makeUnit('CTX-301', {
      type: 'purpose',
      scope: {
        level: 'system',
        components: ['repository'],
        applies_to: ['all_work'],
        temporal: 'always'
      },
      statement: 'C'.repeat(160),
      rationale: 'R'.repeat(160)
    });
    const u2 = makeUnit('CTX-302', {
      type: 'principle',
      scope: {
        level: 'system',
        components: ['agent'],
        applies_to: ['all_agent_actions'],
        temporal: 'always'
      },
      statement: 'D'.repeat(220),
      rationale: 'S'.repeat(220)
    });

    const budgetTokens = Math.ceil(formatContextUnitAsYaml(u1).length / 4);
    const pkg = buildContextPackage({
      units: [u1, u2],
      layer: 1,
      budgetTokens,
      maxUnits: 50
    });

    expect(pkg.units.map((u) => u.unit.id)).toEqual(['CTX-301']);
    expect(pkg.budget.tokens?.requested).toBe(budgetTokens);
    expect(pkg.budget.tokens?.used).toBeGreaterThan(0);
    expect(pkg.budget.chars).toBe(budgetTokens * 4);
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

  it('prioritizes rare intent tokens over low-signal task scaffolding', () => {
    const units: ParsedContextUnit[] = [
      makeUnit('CTX-350', {
        statement: 'Goals decisions and component workflow guidance for registry updates',
        scope: {
          level: 'system',
          components: ['COMP-350'],
          applies_to: ['context_retrieval'],
          temporal: 'always'
        }
      }),
      makeUnit('CTX-351', {
        statement: 'Invariant checks detect architecture drift before registry health degrades',
        scope: {
          level: 'system',
          components: ['COMP-351'],
          applies_to: ['context_retrieval'],
          temporal: 'always'
        }
      })
    ];

    const pkg = buildContextPackage({
      units,
      task: 'Should I update goals and decisions, or invariants and components, when architecture drift appears?',
      goals: [
        {
          id: 'GOAL-350',
          statement: 'Maintain reliable validated workflows',
          related_context: ['CTX-350', 'CTX-351']
        }
      ],
      diagnostics: true,
      budgetChars: 10_000,
      maxUnits: 10
    });

    expect(pkg.units[0]?.unit.id).toBe('CTX-351');
    expect(
      pkg.units[0]?.score_breakdown?.some(
        (entry) => entry.reason.startsWith('task:') && entry.reason.includes('invariant')
      )
    ).toBe(true);
  });

  it('adds a modest boost for direct task matches in curated metadata', () => {
    const units: ParsedContextUnit[] = [
      makeUnit('CTX-352', {
        statement: 'General workflow notes mentioning local context loading in passing',
        tags: ['notes'],
        scope: {
          level: 'system',
          components: ['COMP-352'],
          applies_to: ['general_workflow'],
          temporal: 'always'
        }
      }),
      makeUnit('CTX-353', {
        statement: 'Guidance for local context loading',
        tags: ['retrieval', 'package'],
        scope: {
          level: 'system',
          components: ['COMP-353'],
          applies_to: ['context_retrieval'],
          temporal: 'always'
        }
      })
    ];

    const pkg = buildContextPackage({
      units,
      task: 'package retrieval guidance',
      diagnostics: true,
      budgetChars: 10_000,
      maxUnits: 10
    });

    expect(pkg.units[0]?.unit.id).toBe('CTX-353');
    expect(
      pkg.units[0]?.score_breakdown?.some((entry) => entry.reason.startsWith('task_metadata:'))
    ).toBe(true);
  });

  it('prefers authored fields over incidental support-text matches', () => {
    const units: ParsedContextUnit[] = [
      makeUnit('CTX-354', {
        statement: 'Goals and decisions registries should be updated through validated workflows',
        rationale: 'This keeps architecture drift from corrupting registry state',
        tags: ['goals', 'decisions'],
        scope: {
          level: 'system',
          components: ['COMP-354'],
          applies_to: ['goal_tracking', 'decision_recording'],
          temporal: 'always'
        }
      }),
      makeUnit('CTX-355', {
        type: 'workflow',
        statement: 'Thin editor shell for package commands',
        rationale: 'Reuse the CLI to keep editor integration lightweight',
        evidence: {
          kind: 'paraphrase',
          details:
            'The extension can infer a component from the registry and surface active goals and decisions in the workspace'
        },
        scope: {
          level: 'system',
          components: ['COMP-355'],
          applies_to: ['ide_integration'],
          temporal: 'always'
        }
      })
    ];

    const pkg = buildContextPackage({
      units,
      task: 'Should I update goals and decisions, or invariants and components, when architecture drift appears?',
      diagnostics: true,
      budgetChars: 10_000,
      maxUnits: 10
    });

    expect(pkg.units[0]?.unit.id).toBe('CTX-354');
    expect(
      pkg.units
        .find((entry) => entry.unit.id === 'CTX-355')
        ?.score_breakdown?.some((entry) => entry.reason.startsWith('task_support:'))
    ).toBe(true);
  });

  it('ignores low-signal across scaffolding when richer organization intent exists', () => {
    const units: ParsedContextUnit[] = [
      makeUnit('CTX-356', {
        type: 'purpose',
        scope: {
          level: 'system',
          components: ['repository'],
          applies_to: ['all_work'],
          temporal: 'always'
        },
        statement: 'Repository purpose for agent work',
        rationale: 'Establishes shared direction across tooling'
      }),
      makeUnit('CTX-357', {
        statement: 'Organize content into core concepts, protocols, and registries',
        scope: {
          level: 'system',
          components: ['COMP-357'],
          applies_to: ['folder_structure'],
          temporal: 'always'
        },
        tags: ['organization', 'structure']
      })
    ];

    const pkg = buildContextPackage({
      units,
      task: 'How is content organized across core concepts, protocols, and registries?',
      diagnostics: true,
      budgetChars: 10_000,
      maxUnits: 10
    });

    expect(pkg.units[0]?.unit.id).toBe('CTX-357');
    expect(
      pkg.units
        .find((entry) => entry.unit.id === 'CTX-356')
        ?.score_breakdown?.some((entry) => entry.reason.includes('acros'))
    ).toBe(false);
  });

  it('penalizes shallow generic core matches for multi-token unanchored tasks', () => {
    const units: ParsedContextUnit[] = [
      makeUnit('CTX-358', {
        type: 'purpose',
        scope: {
          level: 'system',
          components: ['repository'],
          applies_to: ['all_work'],
          temporal: 'always'
        },
        statement: 'Repository purpose context',
        tags: ['context']
      }),
      makeUnit('CTX-359', {
        statement:
          'Provide observability metrics that summarize stale context health and drift warnings',
        rationale:
          'Without lightweight observability, stale context and drift accumulate unnoticed',
        scope: {
          level: 'system',
          components: ['COMP-359'],
          applies_to: ['observability', 'health_summary'],
          temporal: 'always'
        },
        tags: ['observability', 'metrics', 'analytics']
      })
    ];

    const pkg = buildContextPackage({
      units,
      task: 'Find observability guidance for detecting drift and stale context.',
      diagnostics: true,
      budgetChars: 10_000,
      maxUnits: 10
    });

    expect(pkg.units.map((entry) => entry.unit.id)).toContain('CTX-359');
    expect(
      pkg.units
        .find((entry) => entry.unit.id === 'CTX-358')
        ?.score_breakdown?.some((entry) => entry.reason === 'penalty:shallow_task_match')
    ).toBe(true);
  });

  it('boosts explicit unit-type intent and demotes mismatches', () => {
    const units: ParsedContextUnit[] = [
      makeUnit('CTX-360', {
        type: 'principle',
        scope: {
          level: 'system',
          components: ['docs'],
          applies_to: ['all_documents'],
          temporal: 'always'
        },
        statement: 'Research documents should stay authoritative',
        tags: ['documentation', 'research']
      }),
      makeUnit('CTX-361', {
        type: 'decision',
        scope: {
          level: 'system',
          components: ['docs'],
          applies_to: ['all_documents'],
          temporal: 'always'
        },
        statement: 'Use Markdown format for registry and research documents',
        tags: ['format', 'documentation']
      })
    ];

    const pkg = buildContextPackage({
      units,
      task: 'Which decision chose Markdown for registries and research documents?',
      diagnostics: true,
      budgetChars: 10_000,
      maxUnits: 10
    });

    expect(pkg.units[0]?.unit.id).toBe('CTX-361');
    expect(
      pkg.units[0]?.score_breakdown?.some((entry) => entry.reason === 'task_type:decision')
    ).toBe(true);
    expect(
      pkg.units
        .find((entry) => entry.unit.id === 'CTX-360')
        ?.score_breakdown?.some((entry) => entry.reason === 'penalty:type_mismatch')
    ).toBe(true);
  });

  it('prunes weak generic tail units when multiple strong task-focused matches exist', () => {
    const units: ParsedContextUnit[] = [
      makeUnit('CTX-370', {
        type: 'decision',
        statement: 'SDK provider runtime integration without shelling out for agent workflows',
        scope: {
          level: 'system',
          components: ['COMP-370'],
          applies_to: ['agent_integration', 'sdk'],
          temporal: 'always'
        },
        tags: ['sdk', 'provider', 'integration']
      }),
      makeUnit('CTX-371', {
        type: 'decision',
        statement: 'SDK integration release path guidance for provider-based runtimes',
        scope: {
          level: 'system',
          components: ['COMP-371'],
          applies_to: ['context_retrieval'],
          temporal: 'always'
        },
        tags: ['sdk', 'integration', 'release']
      }),
      makeUnit('CTX-372', {
        type: 'purpose',
        statement: 'General repository purpose for all work',
        scope: {
          level: 'system',
          components: ['repository'],
          applies_to: ['all_work'],
          temporal: 'always'
        }
      }),
      makeUnit('CTX-373', {
        type: 'principle',
        statement: 'Repository principles should preserve durable project memory',
        scope: {
          level: 'system',
          components: ['memory'],
          applies_to: ['all_documents'],
          temporal: 'always'
        }
      })
    ];

    const pkg = buildContextPackage({
      units,
      task: 'Prepare sdk integration release path for agent runtime without shelling out',
      diagnostics: true,
      explain: true,
      budgetChars: 10_000,
      maxUnits: 10
    });

    expect(pkg.units.map((entry) => entry.unit.id)).toEqual(['CTX-370', 'CTX-371']);
    expect(pkg.diagnostics?.exclusions.some((item) => item.id === 'CTX-372')).toBe(true);
    expect(pkg.diagnostics?.exclusions.some((item) => item.id === 'CTX-373')).toBe(true);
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
        (entry) => entry.reason.includes('markdown') || entry.reason.includes('markdown-first')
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

  it('keeps weak common-token overlaps from exempting generic core candidates', () => {
    const units: ParsedContextUnit[] = [
      makeUnit('CTX-710', {
        type: 'purpose',
        statement: 'Repository purpose and decision support',
        scope: {
          level: 'system',
          components: ['repository'],
          applies_to: ['all_work'],
          temporal: 'always'
        }
      }),
      makeUnit('CTX-711', {
        type: 'decision',
        statement: 'Invariant drift checks for architecture changes',
        scope: {
          level: 'system',
          components: ['COMP-711'],
          applies_to: ['context_retrieval'],
          temporal: 'always'
        }
      })
    ];

    const pkg = buildContextPackage({
      units,
      task: 'decision invariants drift',
      diagnostics: true
    });

    const coreEntry = pkg.units.find((entry) => entry.unit.id === 'CTX-710');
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
