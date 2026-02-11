/**
 * Tests for Context Store CRUD + indexing.
 *
 * Context Units are machine-parsed YAML documents; these tests guard round-trips
 * and schema validation behavior.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ContextStore } from '../src/context-engine/contextStore.js';
import type { ContextUnitDraft } from '../src/context-engine/contextUnitSchema.js';

function sampleDraft(overrides?: Partial<ContextUnitDraft>): ContextUnitDraft {
  return {
    type: 'decision',
    scope: {
      level: 'system',
      components: ['context-engine'],
      applies_to: ['context_storage'],
      temporal: 'always'
    },
    statement: 'Store context units as YAML documents in Markdown files.',
    rationale: 'Keeps context agent-parsable and version-controllable.',
    source: {
      origin: 'repository',
      references: ['agent-cognition-research/templates/context_unit_template.md']
    },
    evidence: {
      kind: 'paraphrase',
      details: 'Template defines YAML fields and storage in Context/.'
    },
    validity: { state: 'confirmed', reviewed: '2026-02-06', review_interval_days: 365 },
    confidence: 'high',
    tags: ['context', 'storage'],
    related: [],
    last_reviewed: '2026-02-06',
    ...overrides
  };
}

describe('ContextStore', () => {
  it('lists seed context from repo Context/', async () => {
    const store = new ContextStore({ rootDir: path.resolve(process.cwd(), 'Context') });
    const units = await store.list();
    expect(units.length).toBeGreaterThanOrEqual(6);
    expect(units.some((u) => u.id === 'CTX-001')).toBe(true);
  });

  it('search finds by tags/fields', async () => {
    const store = new ContextStore({ rootDir: path.resolve(process.cwd(), 'Context') });
    const results = await store.search('continuity');
    expect(results.some((u) => u.id === 'CTX-002')).toBe(true);
  });

  it('adds, updates, and deprecates in an empty store', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-context-'));
    const storeRoot = path.join(tmpRoot, 'Context');
    await fs.mkdir(storeRoot, { recursive: true });

    const store = new ContextStore({ rootDir: storeRoot });
    const added = await store.add(sampleDraft({ id: undefined }));
    expect(added.id).toBe('CTX-001');

    const listed = await store.list();
    expect(listed).toHaveLength(1);
    expect(listed[0]?.id).toBe('CTX-001');

    await store.update('CTX-001', sampleDraft({ statement: 'Updated statement.' }));
    const updated = await store.get('CTX-001');
    expect(updated?.statement).toBe('Updated statement.');

    await store.deprecate('CTX-001', {
      reviewed: '2026-02-06',
      lastReviewed: '2026-02-06',
      reason: 'Superseded.'
    });
    const deprecated = await store.get('CTX-001');
    expect(deprecated?.validity.state).toBe('deprecated');
    expect(deprecated?.rationale).toContain('Deprecation: Superseded.');
  });
});
