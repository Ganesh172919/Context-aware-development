/**
 * Tests for component intelligence helpers.
 *
 * Covers component coverage audit and dependency graph rendering helpers used
 * by `cad comp audit` / `cad comp graph`.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  auditComponentCoverage,
  buildComponentDependencyGraph,
  renderComponentDependencyMermaid
} from '../src/component-registry/componentIntelligence.js';
import type { ComponentEntry } from '../src/component-registry/componentSchema.js';

function component(overrides?: Partial<ComponentEntry>): ComponentEntry {
  return {
    id: 'COMP-001',
    name: 'Component A',
    type: 'structural/library',
    status: 'active',
    stability: 'alpha',
    location: { path: '/src/context-engine/', module: 'tooling' },
    purpose: {
      description: 'desc',
      intent: 'intent'
    },
    interfaces: { provides: [], requires: [] },
    relationships: { dependencies: [], dependents: [], related: [] },
    history: {
      created: '2026-02-07',
      created_by: 'DEC-001',
      last_modified: '2026-02-07',
      modification_count: 1
    },
    metadata: { tags: [], owner: 'project', notes: 'notes' },
    ...overrides
  };
}

describe('componentIntelligence', () => {
  it('builds a deterministic dependency graph and mermaid output', () => {
    const graph = buildComponentDependencyGraph([
      component({
        id: 'COMP-001',
        name: 'A',
        relationships: { dependencies: ['COMP-002'], dependents: [], related: [] }
      }),
      component({
        id: 'COMP-002',
        name: 'B',
        location: { path: '/src/goal-tracker/', module: 'tooling' },
        relationships: { dependencies: [], dependents: ['COMP-001'], related: [] }
      })
    ]);

    expect(graph.nodes.map((n) => n.id)).toEqual(['COMP-001', 'COMP-002']);
    expect(graph.edges).toEqual([{ from: 'COMP-001', to: 'COMP-002' }]);

    const mermaid = renderComponentDependencyMermaid(graph);
    expect(mermaid).toContain('graph TD');
    expect(mermaid).toContain('COMP_001 --> COMP_002');
  });

  it('detects unregistered and missing component paths', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-comp-audit-'));
    await fs.mkdir(path.join(tmpRoot, 'src', 'context-engine'), { recursive: true });
    await fs.mkdir(path.join(tmpRoot, 'src', 'goal-tracker'), { recursive: true });
    await fs.mkdir(path.join(tmpRoot, 'src', 'shared'), { recursive: true });
    await fs.mkdir(path.join(tmpRoot, 'context-ide', 'vscode'), { recursive: true });
    await fs.writeFile(path.join(tmpRoot, 'src', 'cli.ts'), 'export {};\n', 'utf8');

    const report = await auditComponentCoverage(
      [
        component({
          id: 'COMP-001',
          location: { path: '/src/context-engine/', module: 'tooling' }
        }),
        component({
          id: 'COMP-002',
          location: { path: '/src/cli.ts', module: 'tooling' }
        }),
        component({
          id: 'COMP-003',
          location: { path: '/src/does-not-exist/', module: 'tooling' }
        })
      ],
      { repoRoot: tmpRoot }
    );

    expect(report.ok).toBe(false);
    expect(report.unregistered_modules).toEqual(['context-ide/vscode', 'src/goal-tracker']);
    expect(report.missing_locations).toEqual(['src/does-not-exist']);
  });
});
