import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ContextCompiledIndexUnit } from '../src/context-engine/indexRenderer.js';
import { materializeContextUnitsById } from '../src/context-engine/contextMaterializer.js';

const tempDirs: string[] = [];

async function makeTempRoot(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-materializer-'));
  tempDirs.push(root);
  return root;
}

function yamlDoc(options: { id: string; statement: string }): string {
  return `id: ${options.id}
type: decision
scope:
  level: system
  components:
    - COMP-001
  applies_to:
    - context_retrieval
  temporal: always
statement: ${options.statement}
rationale: Test rationale
source:
  origin: repository
  references:
    - README.md
evidence:
  kind: paraphrase
  details: test
validity:
  state: confirmed
  reviewed: '2026-02-12'
  review_interval_days: 365
confidence: high
tags:
  - test
related: []
last_reviewed: '2026-02-12'
`;
}

describe('materializeContextUnitsById', () => {
  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('materializes requested ids from multi-document files using docIndex metadata', async () => {
    const root = await makeTempRoot();
    const contextRoot = path.join(root, 'Context');
    const unitsDir = path.join(contextRoot, 'units');
    await fs.mkdir(unitsDir, { recursive: true });
    const relFile = 'Context/units/CTX-MULTI.md';
    const filePath = path.join(root, ...relFile.split('/'));
    const raw = [
      '# preamble',
      '---',
      yamlDoc({ id: 'CTX-901', statement: 'first doc' }).trimEnd(),
      '---',
      yamlDoc({ id: 'CTX-902', statement: 'second doc' }).trimEnd(),
      ''
    ].join('\n');
    await fs.writeFile(filePath, raw, 'utf8');

    const indexEntries = new Map<string, ContextCompiledIndexUnit>([
      [
        'CTX-901',
        {
          id: 'CTX-901',
          type: 'decision',
          scope: {
            level: 'system',
            components: ['COMP-001'],
            applies_to: ['context_retrieval'],
            temporal: 'always'
          },
          validity: { state: 'confirmed' },
          tags: ['test'],
          related: [],
          statement: 'first doc',
          rationale: 'Test rationale',
          meta: { file: relFile, docIndex: 0 },
          derived: {
            cost_chars: 1,
            tokens: ['first'],
            haystack_hash_sha256: 'abc',
            reviewed: '2026-02-12',
            last_reviewed: '2026-02-12',
            review_interval_days: 365
          }
        }
      ],
      [
        'CTX-902',
        {
          id: 'CTX-902',
          type: 'decision',
          scope: {
            level: 'system',
            components: ['COMP-001'],
            applies_to: ['context_retrieval'],
            temporal: 'always'
          },
          validity: { state: 'confirmed' },
          tags: ['test'],
          related: [],
          statement: 'second doc',
          rationale: 'Test rationale',
          meta: { file: relFile, docIndex: 1 },
          derived: {
            cost_chars: 1,
            tokens: ['second'],
            haystack_hash_sha256: 'def',
            reviewed: '2026-02-12',
            last_reviewed: '2026-02-12',
            review_interval_days: 365
          }
        }
      ]
    ]);

    const materialized = await materializeContextUnitsById({
      projectRoot: root,
      contextRoot,
      indexEntriesById: indexEntries,
      ids: ['CTX-902']
    });

    expect(materialized.size).toBe(1);
    const unit = materialized.get('CTX-902');
    expect(unit?.id).toBe('CTX-902');
    expect(unit?.statement).toBe('second doc');
    expect(unit?.__meta.docIndex).toBe(1);
  });

  it('throws for ids missing from compiled index map', async () => {
    const root = await makeTempRoot();
    const contextRoot = path.join(root, 'Context');
    await fs.mkdir(path.join(contextRoot, 'units'), { recursive: true });

    await expect(
      materializeContextUnitsById({
        projectRoot: root,
        contextRoot,
        indexEntriesById: new Map(),
        ids: ['CTX-999']
      })
    ).rejects.toThrow('not found in compiled index');
  });
});

