/**
 * Tests for evidence manifest schema + artifact reference validation.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  EvidenceManifestSchema,
  validateEvidenceManifest
} from '../src/runtime/evidenceManifest.js';

const tempDirs: string[] = [];

async function makeTempRoot(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-evidence-manifest-'));
  tempDirs.push(root);
  return root;
}

describe('evidence manifest', () => {
  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('accepts a valid manifest when referenced artifacts exist', async () => {
    const root = await makeTempRoot();
    const artifactA = path.join(root, 'docs', 'eval', 'latest', 'a.json');
    const artifactB = path.join(root, 'docs', 'eval', 'latest', 'b.md');
    await fs.mkdir(path.dirname(artifactA), { recursive: true });
    await fs.writeFile(
      artifactA,
      `${JSON.stringify({ generated_at: '2026-02-11T10:00:00.000Z' }, null, 2)}\n`,
      'utf8'
    );
    await fs.writeFile(artifactB, '# sample\n', 'utf8');

    const manifest = {
      version: 'evidence-manifest.v1',
      generated_at: '2026-02-11T11:00:00.000Z',
      git: { head: 'abc123', dirty: false },
      environment: {
        node: 'v22.14.0',
        platform: 'linux',
        release: '6.8.0',
        arch: 'x64'
      },
      commands: [
        {
          id: 'ctx_eval_all',
          command: 'npm run ctx:eval:all',
          args: { top_k: 10 },
          artifacts: ['docs/eval/latest/a.json']
        }
      ],
      artifacts: [
        {
          path: 'docs/eval/latest/a.json',
          generated_at: '2026-02-11T10:00:00.000Z',
          modified_at: '2026-02-11T10:01:00.000Z',
          size_bytes: 120
        },
        {
          path: 'docs/eval/latest/b.md',
          modified_at: '2026-02-11T10:02:00.000Z',
          size_bytes: 32
        }
      ]
    };

    expect(() => EvidenceManifestSchema.parse(manifest)).not.toThrow();
    const result = await validateEvidenceManifest(manifest, {
      projectRoot: root,
      requireExistingArtifacts: true
    });
    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it('fails validation when referenced artifact files are missing', async () => {
    const root = await makeTempRoot();
    const manifest = {
      version: 'evidence-manifest.v1',
      generated_at: '2026-02-11T11:00:00.000Z',
      git: { head: 'abc123', dirty: false },
      environment: {
        node: 'v22.14.0',
        platform: 'linux',
        release: '6.8.0',
        arch: 'x64'
      },
      commands: [
        {
          id: 'release_evidence',
          command: 'npm run release:evidence',
          args: {},
          artifacts: ['docs/eval/latest/missing.json']
        }
      ],
      artifacts: [{ path: 'docs/eval/latest/missing.json', size_bytes: 12 }]
    };

    const result = await validateEvidenceManifest(manifest, {
      projectRoot: root,
      requireExistingArtifacts: true
    });
    expect(result.ok).toBe(false);
    expect(result.errors.some((item) => item.includes('Missing artifact file'))).toBe(true);
  });

  it('fails when a command references an undeclared artifact path', async () => {
    const root = await makeTempRoot();
    const declaredPath = path.join(root, 'docs', 'eval', 'latest', 'declared.json');
    await fs.mkdir(path.dirname(declaredPath), { recursive: true });
    await fs.writeFile(declaredPath, '{}\n', 'utf8');

    const manifest = {
      version: 'evidence-manifest.v1',
      generated_at: '2026-02-11T11:00:00.000Z',
      git: { head: 'abc123', dirty: false },
      environment: {
        node: 'v22.14.0',
        platform: 'linux',
        release: '6.8.0',
        arch: 'x64'
      },
      commands: [
        {
          id: 'ctx_eval_all',
          command: 'node scripts/run-retrieval-evals.mjs --mode both --top-k 10',
          args: { mode: 'both', top_k: 10 },
          artifacts: ['docs/eval/latest/missing-from-artifacts-array.json']
        }
      ],
      artifacts: [{ path: 'docs/eval/latest/declared.json', size_bytes: 3 }]
    };

    const result = await validateEvidenceManifest(manifest, {
      projectRoot: root,
      requireExistingArtifacts: true
    });
    expect(result.ok).toBe(false);
    expect(
      result.errors.some((item) =>
        item.includes(
          'references undeclared artifact: docs/eval/latest/missing-from-artifacts-array.json'
        )
      )
    ).toBe(true);
  });

  it('validates manifest contracts that include docs-frontmatter and dashboard artifacts', async () => {
    const root = await makeTempRoot();
    const docsFrontmatterPath = path.join(root, 'docs', 'eval', 'latest', 'docs-frontmatter.json');
    const dashboardPath = path.join(root, 'docs', 'eval', 'latest', 'baseline-dashboard.json');
    await fs.mkdir(path.dirname(docsFrontmatterPath), { recursive: true });
    await fs.writeFile(
      docsFrontmatterPath,
      `${JSON.stringify({ required_fields: ['doc_id'], findings: [] }, null, 2)}\n`,
      'utf8'
    );
    await fs.writeFile(
      dashboardPath,
      `${JSON.stringify({ generated_at: '2026-02-12T10:00:00.000Z' }, null, 2)}\n`,
      'utf8'
    );

    const manifest = {
      version: 'evidence-manifest.v1',
      generated_at: '2026-02-12T11:00:00.000Z',
      git: { head: 'abc123', dirty: false },
      environment: {
        node: 'v22.14.0',
        platform: 'linux',
        release: '6.8.0',
        arch: 'x64'
      },
      commands: [
        {
          id: 'docs_frontmatter',
          command: 'node scripts/docs/check-frontmatter.mjs --json',
          args: {},
          artifacts: ['docs/eval/latest/docs-frontmatter.json']
        },
        {
          id: 'baseline_dashboard',
          command: 'npm run baseline:dashboard',
          args: {},
          artifacts: ['docs/eval/latest/baseline-dashboard.json']
        }
      ],
      artifacts: [
        { path: 'docs/eval/latest/docs-frontmatter.json', size_bytes: 10 },
        { path: 'docs/eval/latest/baseline-dashboard.json', size_bytes: 10 }
      ]
    };

    const result = await validateEvidenceManifest(manifest, {
      projectRoot: root,
      requireExistingArtifacts: true
    });
    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
  });
});
