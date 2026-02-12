/**
 * Tests for Goal Store (registry parsing + validation).
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { GoalStore } from '../src/goal-tracker/goalStore.js';
import type { GoalDraft } from '../src/goal-tracker/goalSchema.js';

function sampleGoalDraft(overrides?: Partial<GoalDraft>): GoalDraft {
  return {
    statement: 'Add goal tracker CLI commands.',
    level: 'secondary',
    parent_goal: 'GOAL-001',
    status: 'active',
    priority: 8,
    success_criteria: ['`cad goal` supports CRUD + validation.'],
    failure_modes: ['Goals drift without validation.'],
    non_goals: [],
    related_context: [],
    metadata: {
      created: '2026-02-06',
      updated: '2026-02-06',
      owner: 'project',
      tags: ['tooling', 'goals']
    },
    ...overrides
  };
}

describe('GoalStore', () => {
  it('validates the repo goals registry', async () => {
    const store = new GoalStore();
    const result = await store.validate();
    expect(result.ok).toBe(true);
  });

  it('adds a goal to a copied registry file', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-goals-'));
    const registryPath = path.join(tmpRoot, 'goals_registry.md');
    await fs.copyFile(
      path.resolve(process.cwd(), 'agent-cognition-research/registries/goals_registry.md'),
      registryPath
    );

    const store = new GoalStore({ registryPath });
    const before = await store.list();
    const max = before
      .map((g) => Number.parseInt(g.id.split('-')[1] ?? '0', 10))
      .filter((n) => Number.isFinite(n))
      .reduce((acc, n) => Math.max(acc, n), 0);
    const expectedId = `GOAL-${String(max + 1).padStart(3, '0')}`;

    const added = await store.add(sampleGoalDraft({ id: 'GOAL-XXX' }));
    expect(added.id).toBe(expectedId);

    const goals = await store.list();
    expect(goals.some((g) => g.id === expectedId)).toBe(true);
  });

  it('parses marker-anchored goals when heading is renamed', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-goals-marker-'));
    const registryPath = path.join(tmpRoot, 'goals_registry.md');
    await fs.copyFile(
      path.resolve(process.cwd(), 'agent-cognition-research/registries/goals_registry.md'),
      registryPath
    );

    const content = await fs.readFile(registryPath, 'utf8');
    await fs.writeFile(
      registryPath,
      content.replace('## Current Goals', '## Goals Snapshot'),
      'utf8'
    );

    const store = new GoalStore({ registryPath });
    const goals = await store.list();
    expect(goals.length).toBeGreaterThan(0);
    expect(goals.some((goal) => goal.id === 'GOAL-001')).toBe(true);
  });
});
