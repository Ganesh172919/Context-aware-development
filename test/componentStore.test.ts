/**
 * Tests for the Component Store (registry parsing + validation).
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ComponentStore } from '../src/component-registry/componentStore.js';
import type { ComponentDraft } from '../src/component-registry/componentSchema.js';

function sampleComponentDraft(overrides?: Partial<ComponentDraft>): ComponentDraft {
  return {
    name: 'Example Component Registry Entry',
    type: 'structural/library',
    status: 'active',
    stability: 'alpha',
    location: { path: '/src/example/', module: 'tooling' },
    purpose: {
      description: 'Example component for tests',
      intent: 'Validate component registry tooling'
    },
    interfaces: { provides: ['example'], requires: [] },
    relationships: { dependencies: [], dependents: [], related: [] },
    history: {
      created: '2026-02-06',
      created_by: 'DEC-000',
      last_modified: '2026-02-06',
      modification_count: 1
    },
    metadata: { tags: ['test'], owner: 'project', notes: 'Test-only component' },
    ...overrides
  };
}

describe('ComponentStore', () => {
  it('validates the repo component registry', async () => {
    const store = new ComponentStore();
    const result = await store.validate();
    expect(result.ok).toBe(true);
  });

  it('adds a component to a copied registry file', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-components-'));
    const registryPath = path.join(tmpRoot, 'component_registry.md');
    await fs.copyFile(
      path.resolve(process.cwd(), 'agent-cognition-research/registries/component_registry.md'),
      registryPath
    );

    const store = new ComponentStore({ registryPath });
    const before = await store.list();
    const max = before
      .map((c) => Number.parseInt(c.id.split('-')[1] ?? '0', 10))
      .filter((n) => Number.isFinite(n))
      .reduce((acc, n) => Math.max(acc, n), 0);
    const expectedId = `COMP-${String(max + 1).padStart(3, '0')}`;

    const added = await store.add(sampleComponentDraft({ id: 'COMP-XXX' }));
    expect(added.id).toBe(expectedId);

    const list = await store.list();
    expect(list.some((c) => c.id === expectedId)).toBe(true);
  });

  it('parses marker-anchored component sections when a heading is renamed', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-components-marker-'));
    const registryPath = path.join(tmpRoot, 'component_registry.md');
    await fs.copyFile(
      path.resolve(process.cwd(), 'agent-cognition-research/registries/component_registry.md'),
      registryPath
    );

    const content = await fs.readFile(registryPath, 'utf8');
    await fs.writeFile(
      registryPath,
      content.replace('### Active Components', '### Active Components Snapshot'),
      'utf8'
    );

    const store = new ComponentStore({ registryPath });
    const list = await store.list();
    expect(list.length).toBeGreaterThan(0);
    expect(list.some((component) => component.id === 'COMP-003')).toBe(true);
  });
});
