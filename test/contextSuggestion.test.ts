/**
 * Tests for context suggestion lifecycle.
 *
 * Covers generating suggestions from change signals and applying/dismissing them.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_EXEC_TIMEOUT_MS } from './helpers/exec.js';
import { ContextStore } from '../src/context-engine/contextStore.js';
import {
  applyContextSuggestion,
  dismissContextSuggestion,
  generateContextSuggestionBatch,
  listContextSuggestions
} from '../src/context-engine/contextSuggestion.js';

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

async function initFixtureRepo(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-suggest-'));
  tempDirs.push(root);

  await fs.mkdir(path.join(root, 'src'), { recursive: true });
  await fs.mkdir(path.join(root, 'Context'), { recursive: true });
  await fs.mkdir(path.join(root, 'agent-cognition-research', 'registries'), { recursive: true });

  await fs.writeFile(path.join(root, 'src', 'demo.ts'), 'export const demo = 1;\n', 'utf8');
  await fs.writeFile(
    path.join(root, 'agent-cognition-research', 'registries', 'goals_registry.md'),
    '# Goals\n',
    'utf8'
  );

  await runGit(root, ['init']);
  await runGit(root, ['config', 'user.email', 'cad-test@example.com']);
  await runGit(root, ['config', 'user.name', 'cad-test']);
  await runGit(root, ['add', '--all']);
  await runGit(root, ['commit', '--no-gpg-sign', '-m', 'init']);
  return root;
}

describe('context suggestions', () => {
  afterEach(async () => {
    while (tempDirs.length > 0) {
      const next = tempDirs.pop();
      if (!next) continue;
      await fs.rm(next, { recursive: true, force: true });
    }
  });

  it('generates deterministic suggestions and suppresses duplicates', async () => {
    const root = await initFixtureRepo();
    await fs.writeFile(path.join(root, 'src', 'demo.ts'), 'export const demo = 2;\n', 'utf8');
    await fs.writeFile(
      path.join(root, 'agent-cognition-research', 'registries', 'goals_registry.md'),
      '# Goals\n# changed\n',
      'utf8'
    );

    const first = await generateContextSuggestionBatch({ projectRoot: root, fromDiff: true });
    const second = await generateContextSuggestionBatch({ projectRoot: root, fromDiff: true });

    expect(first.suggestions.length).toBeGreaterThan(0);
    expect(second.suggestions.map((item) => item.id)).toEqual(
      first.suggestions.map((item) => item.id)
    );

    const stored = await listContextSuggestions({ projectRoot: root, status: 'open' });
    expect(stored.length).toBe(first.suggestions.length);
  }, 20_000);

  it('applies and dismisses suggestions through the persisted store', async () => {
    const root = await initFixtureRepo();
    await fs.writeFile(path.join(root, 'src', 'demo.ts'), 'export const demo = 3;\n', 'utf8');
    await fs.writeFile(
      path.join(root, 'agent-cognition-research', 'registries', 'goals_registry.md'),
      '# Goals\n# another change\n',
      'utf8'
    );

    const batch = await generateContextSuggestionBatch({ projectRoot: root, fromDiff: true });
    expect(batch.suggestions.length).toBeGreaterThan(0);

    const first = batch.suggestions[0];
    if (!first) throw new Error('Expected at least one suggestion');
    const applied = await applyContextSuggestion({
      projectRoot: root,
      id: first.id,
      writeIndex: false
    });
    expect(applied.applied.id).toMatch(/^CTX-\d{3}$/);
    expect(applied.suggestion.status).toBe('applied');

    const remaining = (await listContextSuggestions({ projectRoot: root, status: 'open' })).find(
      (item) => item.id !== first.id
    );
    if (!remaining) return;

    const dismissed = await dismissContextSuggestion({
      projectRoot: root,
      id: remaining.id,
      reason: 'not useful'
    });
    expect(dismissed.status).toBe('dismissed');
  }, 20_000);

  it('links changed_component suggestions to scoped context ids', async () => {
    const root = await initFixtureRepo();
    const contextStore = new ContextStore({ rootDir: path.join(root, 'Context') });
    await contextStore.add({
      id: 'CTX-001',
      type: 'decision',
      scope: {
        level: 'component',
        components: ['COMP-001'],
        applies_to: ['context_retrieval'],
        temporal: 'always'
      },
      statement: 'Track component-level change intent for COMP-001.',
      rationale: 'Synthetic test fixture for suggestion related-context linking.',
      source: { origin: 'repository', references: ['src/demo.ts'] },
      evidence: {
        kind: 'paraphrase',
        details: 'Generated for context suggestion integration test.'
      },
      validity: { state: 'confirmed', reviewed: '2026-02-13', review_interval_days: 30 },
      confidence: 'medium',
      tags: ['test'],
      related: [],
      last_reviewed: '2026-02-13'
    });

    await fs.writeFile(path.join(root, 'src', 'demo.ts'), 'export const demo = 5;\n', 'utf8');
    const batch = await generateContextSuggestionBatch({
      projectRoot: root,
      fromDiff: true,
      componentLocations: [{ id: 'COMP-001', path: 'src' }]
    });

    const changedComponentSuggestion = batch.suggestions.find(
      (item) => item.reason === 'changed_component' && item.metadata.component_id === 'COMP-001'
    );
    expect(changedComponentSuggestion).toBeTruthy();
    expect(changedComponentSuggestion?.draft.related).toContain('CTX-001');
  }, 20_000);

  it('links working-tree suggestions to active-goal related_context ids', async () => {
    const root = await initFixtureRepo();
    await fs.writeFile(path.join(root, 'src', 'demo.ts'), 'export const demo = 6;\n', 'utf8');

    const batch = await generateContextSuggestionBatch({
      projectRoot: root,
      fromDiff: true,
      activeGoalRelatedContext: ['CTX-007', 'CTX-042', 'CTX-042']
    });
    const workingTreeSuggestion = batch.suggestions.find(
      (item) => item.reason === 'working_tree_summary'
    );
    expect(workingTreeSuggestion).toBeTruthy();
    expect(workingTreeSuggestion?.draft.related).toEqual(['CTX-007', 'CTX-042']);
  }, 20_000);
});
