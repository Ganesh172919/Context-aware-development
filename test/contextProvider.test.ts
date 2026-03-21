/**
 * Tests for the SDK `ContextProvider`.
 *
 * Verifies it mirrors CLI retrieval behavior while remaining dependency-light.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ContextProvider } from '../src/cad-sdk/contextProvider.js';

describe('ContextProvider (cad-sdk)', () => {
  it('builds a package from the repo stores', async () => {
    const provider = new ContextProvider({ projectRoot: process.cwd() });
    const pkg = await provider.buildPackage({ task: 'goal alignment' });
    expect(pkg.units.length).toBeGreaterThan(0);
    expect(pkg.goals.some((g) => g.id === 'GOAL-001')).toBe(true);
  });

  it('supports diagnostics and retrieval weight overrides', async () => {
    const provider = new ContextProvider({ projectRoot: process.cwd() });
    const pkg = await provider.buildPackage({
      task: 'context package retrieval',
      diagnostics: true,
      retrievalWeights: { task_token: 25 }
    });

    expect(pkg.diagnostics).toBeTruthy();
    expect(pkg.diagnostics?.weights.task_token).toBe(25);
    expect(pkg.units.length).toBeGreaterThan(0);
  });

  it('profiles local runs with token budgets and optimization guidance', async () => {
    const provider = new ContextProvider({ projectRoot: process.cwd() });
    const profile = await provider.profileLocalRun({
      task: 'Trace token waste in the local agent workflow',
      provider: 'mock',
      budgetTokens: 900,
      budgetUsd: 1,
      maxUnits: 8
    });

    expect(profile.mode).toBe('profile');
    expect(profile.retrieval.tokens_budget).toBe(900);
    expect(profile.retrieval.selected_units).toBeGreaterThan(0);
    expect(profile.optimization.risk_level).toMatch(/low|medium|high/);
    expect(Array.isArray(profile.optimization.recommendations)).toBe(true);
  });

  it('throws when an explicit goal id is not found', async () => {
    const provider = new ContextProvider({ projectRoot: process.cwd() });
    await expect(provider.buildPackage({ goalIds: ['GOAL-999999'] })).rejects.toThrow(
      'Goal not found'
    );
  });

  it('builds ids and yaml output formats', async () => {
    const provider = new ContextProvider({ projectRoot: process.cwd() });

    const ids = await provider.buildPackageText({ task: 'goal alignment', format: 'ids' });
    const firstId = ids.trim().split(/\r?\n/)[0];
    expect(firstId).toMatch(/^CTX-\d{3}$/);

    const yaml = await provider.buildPackageText({ task: 'goal alignment', format: 'yaml' });
    expect(yaml.startsWith('---\n')).toBe(true);
    expect(yaml).toContain('\nid: CTX-');
  });

  it('rejects unsupported output formats', async () => {
    const provider = new ContextProvider({ projectRoot: process.cwd() });
    await expect(provider.buildPackageText({ format: 'markdown' as never })).rejects.toThrow(
      'Invalid format'
    );
  });

  it('supports suggestion, feedback, and doctor utility methods', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-sdk-provider-'));
    try {
      const provider = new ContextProvider({ projectRoot: process.cwd() });
      const suggestions = await provider.suggestContext({
        fromDiff: true,
        suggestionsDir: path.join(tempDir, 'suggestions')
      });
      expect(Array.isArray(suggestions.suggestions)).toBe(true);

      const feedback = await provider.recordRetrievalFeedback(
        {
          task: 'sdk utility test',
          accepted_ids: ['CTX-012'],
          rejected_ids: [],
          strategy: 'legacy'
        },
        { filePath: path.join(tempDir, 'events.jsonl') }
      );
      expect(feedback.id).toMatch(/^FDB-/);

      const doctor = await provider.runContextDoctor({ maxFindings: 5 });
      expect(typeof doctor.summary.total).toBe('number');
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it('supports explain and task-session workflow methods', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-sdk-task-session-'));
    try {
      const provider = new ContextProvider({ projectRoot: process.cwd() });

      const explanation = await provider.explainPackage({
        task: 'Improve sdk provider integration workflow',
        strategy: 'adaptive-v1'
      });
      expect(explanation.strategy).toBe('adaptive-v1');
      expect(explanation.selected_units.length).toBeGreaterThan(0);

      const sessionsDir = path.join(tempDir, 'task-sessions');
      const analyticsFile = path.join(tempDir, 'events.jsonl');

      const started = await provider.startTaskSession({
        task: 'SDK task workflow test',
        strategy: 'adaptive-v1',
        sessionsDir,
        analytics: true,
        analyticsFile
      });
      expect(started.session.status).toBe('in_progress');
      expect(started.contextPackage.explanation).toBeTruthy();

      const checkpointed = await provider.checkpointTaskSession({
        id: started.session.id,
        fromDiff: true,
        sessionsDir,
        analytics: true,
        analyticsFile
      });
      expect(checkpointed.session.id).toBe(started.session.id);
      expect(Array.isArray(checkpointed.suggestions.suggestions)).toBe(true);

      const closed = await provider.closeTaskSession({
        id: started.session.id,
        success: true,
        decisionIds: ['DEC-001'],
        contextIds: ['CTX-001'],
        sessionsDir,
        analytics: true,
        analyticsFile
      });
      expect(closed.session.status).toBe('completed');

      const analyticsRaw = await fs.readFile(analyticsFile, 'utf8');
      const lines = analyticsRaw
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      expect(lines.length).toBe(3);
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  }, 30_000);

  it('supports cache management and goal doctor methods', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-sdk-cache-'));
    try {
      await fs.mkdir(path.join(tempDir, 'Context', 'units'), { recursive: true });
      await fs.mkdir(path.join(tempDir, 'agent-cognition-research', 'registries'), {
        recursive: true
      });

      await fs.writeFile(
        path.join(tempDir, 'Context', 'units', 'CTX-001.md'),
        [
          'id: CTX-001',
          '',
          'type: purpose',
          '',
          'scope:',
          '  level: system',
          '  components: [COMP-001]',
          '  applies_to: [all_work]',
          '  temporal: always',
          '',
          'statement: |',
          '  Minimal fixture context unit.',
          '',
          'rationale: |',
          '  Provides a stable test corpus for SDK cache APIs.',
          '',
          'source:',
          '  origin: repository',
          '  references:',
          '    - fixture',
          '',
          'evidence:',
          '  kind: paraphrase',
          '  details: |',
          '    Fixture evidence.',
          '',
          'validity:',
          '  state: confirmed',
          '  reviewed: 2026-02-11',
          '  review_interval_days: 365',
          '',
          'confidence: medium',
          '',
          'tags: []',
          '',
          'related: []',
          '',
          'last_reviewed: 2026-02-11',
          ''
        ].join('\n'),
        'utf8'
      );

      await fs.writeFile(
        path.join(tempDir, 'agent-cognition-research', 'registries', 'goals_registry.md'),
        [
          '# Goals Registry',
          '',
          '## Current Goals',
          '',
          '```yaml',
          '- id: GOAL-001',
          '  statement: Fixture primary goal',
          '  level: primary',
          '  parent_goal: null',
          '  status: active',
          '  priority: 1',
          '  success_criteria: ["ok"]',
          '  failure_modes: ["none"]',
          '  non_goals: []',
          '  related_context: [CTX-001]',
          '  metadata:',
          '    created: 2026-02-11',
          '    updated: 2026-02-11',
          '    owner: test',
          '    tags: []',
          '```',
          ''
        ].join('\n'),
        'utf8'
      );

      const provider = new ContextProvider({ projectRoot: tempDir });

      const initial = await provider.getContextCacheStatus({ dims: 64 });
      expect(initial.key).toMatch(/^[a-f0-9]{64}$/);

      const warmed = await provider.warmContextCaches({
        index: true,
        embeddings: true,
        dims: 64
      });
      expect(warmed.key).toBe(initial.key);
      expect(warmed.retrieval.cache_path).toContain('.cad/cache/context/');

      const afterWarm = await provider.getContextCacheStatus({ dims: 64 });
      expect(afterWarm.retrieval.exists).toBe(true);
      expect(afterWarm.context_index.exists).toBe(true);
      expect(afterWarm.semsearch.exists).toBe(true);

      const goalDoctor = await provider.runGoalDoctor();
      expect(goalDoctor.summary.active_goals_total).toBe(1);
      expect(goalDoctor.summary.active_missing_related_context).toBe(0);
      expect(goalDoctor.summary.active_broken_related_context_links).toBe(0);

      const cleared = await provider.clearContextCaches();
      expect(cleared.key).toBe(initial.key);
      expect(cleared.removed.length).toBeGreaterThan(0);
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it('supports context review due listing and mark workflow', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-sdk-review-'));
    try {
      await fs.mkdir(path.join(tempDir, 'Context', 'units'), { recursive: true });
      await fs.writeFile(
        path.join(tempDir, 'Context', 'units', 'CTX-900.md'),
        [
          'id: CTX-900',
          '',
          'type: decision',
          '',
          'scope:',
          '  level: system',
          '  components: [COMP-001]',
          '  applies_to: [context_retrieval]',
          '  temporal: always',
          '',
          'statement: |',
          '  Review lifecycle SDK fixture.',
          '',
          'rationale: |',
          '  Ensures SDK review queue and mark APIs stay in parity with CLI.',
          '',
          'source:',
          '  origin: repository',
          '  references:',
          '    - README.md',
          '',
          'evidence:',
          '  kind: paraphrase',
          '  details: fixture',
          '',
          'validity:',
          '  state: needs_confirmation',
          '  reviewed: 2025-01-01',
          '  review_interval_days: 30',
          '',
          'confidence: medium',
          '',
          'tags: [fixture]',
          '',
          'related: []',
          '',
          'last_reviewed: 2025-01-01',
          ''
        ].join('\n'),
        'utf8'
      );

      const provider = new ContextProvider({ projectRoot: tempDir });

      const due = await provider.listReviewDue({ today: '2026-02-12' });
      expect(due.due_total).toBe(1);
      expect(due.due[0]?.id).toBe('CTX-900');

      const dryRun = await provider.markReviewed(['CTX-900'], {
        today: '2026-02-12',
        dryRun: true,
        state: 'confirmed',
        reviewIntervalDays: 60
      });
      expect(dryRun.dry_run).toBe(true);
      expect(dryRun.updated_count).toBe(1);
      const stillDue = await provider.listReviewDue({ today: '2026-02-12' });
      expect(stillDue.due_total).toBe(1);

      const marked = await provider.markReviewed(['CTX-900'], {
        today: '2026-02-12',
        state: 'confirmed',
        reviewIntervalDays: 60
      });
      expect(marked.dry_run).toBe(false);
      expect(marked.index_regenerated).toBe(true);
      expect(marked.updated[0]?.next.reviewed).toBe('2026-02-12');
      expect(marked.updated[0]?.next.review_interval_days).toBe(60);

      const after = await provider.listReviewDue({ today: '2026-02-12' });
      expect(after.due_total).toBe(0);

      const indexRaw = await fs.readFile(path.join(tempDir, 'Context', 'index.md'), 'utf8');
      expect(indexRaw).toContain('CTX-900');
      expect(indexRaw).toContain('2026-02-12');

      const score = await provider.scoreContext({ today: '2026-02-12', limit: 5 });
      expect(score.total_units).toBe(1);
      expect(score.scored_total).toBe(1);
      expect(score.scored_units[0]?.id).toBe('CTX-900');

      const portfolio = await provider.portfolioReport({ today: '2026-02-12', topN: 5 });
      expect(portfolio.summary.total_units).toBe(1);
      expect(portfolio.top_value_units[0]?.id).toBe('CTX-900');
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });
});
