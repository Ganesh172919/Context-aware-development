import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { runCadCli, DEFAULT_EXEC_TIMEOUT_MS } from './helpers/exec.js';
import { ContextStore } from '../src/context-engine/contextStore.js';
import { generateContextSuggestionBatch } from '../src/context-engine/contextSuggestion.js';

const execFileAsync = promisify(execFile);
const tempDirs: string[] = [];

async function runGit(cwd: string, args: string[]): Promise<void> {
  await execFileAsync(
    'git',
    ['-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main', ...args],
    {
      cwd,
      timeout: DEFAULT_EXEC_TIMEOUT_MS,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0'
      }
    }
  );
}

async function makeProjectFixture(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-graph-suggestion-'));
  tempDirs.push(root);

  await fs.cp(path.resolve(process.cwd(), 'Context'), path.join(root, 'Context'), {
    recursive: true
  });
  await fs.cp(path.resolve(process.cwd(), 'Iterations'), path.join(root, 'Iterations'), {
    recursive: true
  });
  await fs.cp(
    path.resolve(process.cwd(), 'agent-cognition-research', 'registries'),
    path.join(root, 'agent-cognition-research', 'registries'),
    { recursive: true }
  );
  await fs.mkdir(path.join(root, 'src'), { recursive: true });
  await fs.writeFile(path.join(root, 'src', 'demo.ts'), 'export const demo = 1;\n', 'utf8');

  await runGit(root, ['init']);
  await runGit(root, ['config', 'user.email', 'cad-test@example.com']);
  await runGit(root, ['config', 'user.name', 'cad-test']);
  await runGit(root, ['add', '--all']);
  await runGit(root, ['commit', '--no-gpg-sign', '-m', 'init']);
  return root;
}

describe('graph stats suggestion connectivity', () => {
  afterEach(async () => {
    while (tempDirs.length > 0) {
      const next = tempDirs.pop();
      if (!next) continue;
      await fs.rm(next, { recursive: true, force: true });
    }
  });

  it('reports non-zero SUG_DRAFT_RELATED edges when suggestions include related context', async () => {
    const root = await makeProjectFixture();
    const store = new ContextStore({ rootDir: path.join(root, 'Context') });
    await store.add({
      id: 'CTX-999',
      type: 'decision',
      scope: {
        level: 'component',
        components: ['COMP-901'],
        applies_to: ['context_retrieval'],
        temporal: 'always'
      },
      statement: 'Synthetic context linked to changed component suggestions.',
      rationale: 'Fixture for graph suggestion connectivity integration.',
      source: { origin: 'repository', references: ['src/demo.ts'] },
      evidence: { kind: 'paraphrase', details: 'Integration test fixture.' },
      validity: { state: 'confirmed', reviewed: '2026-02-13', review_interval_days: 30 },
      confidence: 'medium',
      tags: ['synthetic'],
      related: [],
      last_reviewed: '2026-02-13'
    });

    await fs.writeFile(path.join(root, 'src', 'demo.ts'), 'export const demo = 2;\n', 'utf8');
    const batch = await generateContextSuggestionBatch({
      projectRoot: root,
      fromDiff: true,
      componentLocations: [{ id: 'COMP-901', path: 'src' }]
    });
    expect(
      batch.suggestions.some(
        (item) =>
          item.reason === 'changed_component' &&
          item.metadata.component_id === 'COMP-901' &&
          item.draft.related.includes('CTX-999')
      )
    ).toBe(true);

    const stats = await runCadCli(['--project-root', root, 'graph', 'stats', '--json'], {
      timeoutMs: 40_000
    });
    const parsed = JSON.parse(stats.stdout) as {
      metrics: { edge_counts: { SUG_DRAFT_RELATED: number } };
      quality: {
        suggestion_related_edges_total: number;
        suggestions_with_related_rate: number;
      };
    };
    expect(parsed.metrics.edge_counts.SUG_DRAFT_RELATED).toBeGreaterThan(0);
    expect(parsed.quality.suggestion_related_edges_total).toBeGreaterThan(0);
    expect(parsed.quality.suggestions_with_related_rate).toBeGreaterThan(0);
  }, 60_000);
});
