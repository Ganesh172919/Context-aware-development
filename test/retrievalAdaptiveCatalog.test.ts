/**
 * Tests for adaptive retrieval behavior.
 *
 * Covers task-family inference and component catalog anchoring used by the
 * `adaptive-v1` retrieval strategy.
 */
import { describe, expect, it } from 'vitest';
import type { ParsedContextUnit } from '../src/context-engine/io.js';
import type { ComponentEntry } from '../src/component-registry/componentSchema.js';
import { buildContextPackage } from '../src/context-engine/retrieval.js';

function makeUnit(id: string, overrides?: Partial<ParsedContextUnit>): ParsedContextUnit {
  const base: ParsedContextUnit = {
    id,
    type: 'decision',
    scope: {
      level: 'system',
      components: ['COMP-001'],
      applies_to: ['context_retrieval'],
      temporal: 'always'
    },
    statement: `Statement for ${id}.`,
    rationale: `Rationale for ${id}.`,
    source: { origin: 'repository', references: ['README.md'] },
    evidence: { kind: 'paraphrase', details: `Evidence for ${id}.` },
    validity: { state: 'confirmed', reviewed: '2026-02-11', review_interval_days: 30 },
    confidence: 'high',
    tags: [],
    related: [],
    last_reviewed: '2026-02-11',
    __meta: { file: `${id}.md`, docIndex: 0 }
  };
  return { ...base, ...overrides };
}

function makeComponent(overrides?: Partial<ComponentEntry>): ComponentEntry {
  return {
    id: 'COMP-001',
    name: 'ContextOS Bootstrap',
    type: 'infrastructure/core',
    status: 'active',
    stability: 'alpha',
    location: { path: '/Context/', module: 'contextos' },
    purpose: {
      description: 'Maintain deterministic local-first scaffolding.',
      intent: 'Keep baseline checks green.'
    },
    interfaces: { provides: [], requires: [] },
    relationships: { dependencies: [], dependents: [], related: [] },
    history: {
      created: '2026-02-11',
      created_by: 'DEC-000',
      last_modified: '2026-02-11',
      modification_count: 1
    },
    metadata: { tags: [], owner: 'project', notes: 'seed' },
    ...overrides
  };
}

describe('adaptive retrieval component catalog inference', () => {
  it('infers adaptive components from catalog metadata fields', () => {
    const units: ParsedContextUnit[] = [
      makeUnit('CTX-100', {
        scope: {
          level: 'component',
          components: ['COMP-100'],
          applies_to: ['context_retrieval'],
          temporal: 'always'
        },
        statement: 'SDK provider runtime integration guidance for task workflows'
      }),
      makeUnit('CTX-200', {
        scope: {
          level: 'component',
          components: ['COMP-200'],
          applies_to: ['context_retrieval'],
          temporal: 'always'
        },
        statement: 'Editor extension command wiring and UX integration'
      })
    ];

    const componentCatalog: ComponentEntry[] = [
      makeComponent({
        id: 'COMP-100',
        name: 'SDK Runtime Provider',
        type: 'runtime/sdk',
        location: { path: '/src/cad-sdk/', module: 'sdk-runtime' },
        purpose: {
          description: 'Programmatic SDK provider runtime for ContextOS.',
          intent: 'Enable runtime package composition from code.'
        },
        metadata: { tags: ['sdk', 'provider', 'runtime'], owner: 'sdk', notes: 'active' }
      }),
      makeComponent({
        id: 'COMP-200',
        name: 'VS Code Extension',
        type: 'editor/extension',
        location: { path: '/context-ide/vscode/', module: 'extension' },
        purpose: {
          description: 'Editor integrations and command affordances.',
          intent: 'Expose ContextOS workflows in the editor.'
        },
        metadata: { tags: ['editor', 'extension'], owner: 'editor', notes: 'active' }
      })
    ];

    const pkg = buildContextPackage({
      units,
      task: 'Improve sdk provider runtime integration',
      layer: 2,
      strategy: 'adaptive-v1',
      diagnostics: true,
      componentCatalog
    });

    expect(pkg.components).toContain('COMP-100');
    expect(pkg.diagnostics?.adaptive_v1?.inferred_components).toContain('COMP-100');
    expect(pkg.units[0]?.unit.id).toBe('CTX-100');
    expect(pkg.units[0]?.why.some((reason) => reason.startsWith('adaptive:component_infer:'))).toBe(
      true
    );
  });

  it('does not infer component ids when catalog is omitted', () => {
    const units: ParsedContextUnit[] = [
      makeUnit('CTX-100', {
        scope: {
          level: 'component',
          components: ['COMP-100'],
          applies_to: ['context_retrieval'],
          temporal: 'always'
        },
        statement: 'SDK provider runtime integration guidance for task workflows'
      })
    ];

    const pkg = buildContextPackage({
      units,
      task: 'Improve sdk provider runtime integration',
      layer: 2,
      strategy: 'adaptive-v1',
      diagnostics: true
    });

    expect(pkg.components).toEqual([]);
    expect(pkg.diagnostics?.adaptive_v1?.inferred_components).toEqual([]);
    expect(
      pkg.units.some((entry) =>
        entry.why.some((reason) => reason.startsWith('adaptive:component_infer:'))
      )
    ).toBe(false);
  });
});
