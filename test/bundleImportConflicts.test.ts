/**
 * Tests for bundle conflict visibility and deterministic import strategies.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { afterEach, describe, expect, it } from 'vitest';
import { runNode, runNodeExpectFailure } from './helpers/exec.js';
import { ContextStore } from '../src/context-engine/contextStore.js';
import type { ParsedContextUnit } from '../src/context-engine/io.js';
import { InvariantStore } from '../src/invariant-guardian/invariantStore.js';
import type { InvariantEntry } from '../src/invariant-guardian/invariantSchema.js';

const tempDirs: string[] = [];

async function makeFixtureProject(): Promise<string> {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-bundle-conflicts-'));
  tempDirs.push(tmp);
  await fs.mkdir(path.join(tmp, 'agent-cognition-research'), { recursive: true });
  await fs.cp(path.resolve(process.cwd(), 'Context'), path.join(tmp, 'Context'), {
    recursive: true
  });
  await fs.cp(path.resolve(process.cwd(), 'Iterations'), path.join(tmp, 'Iterations'), {
    recursive: true
  });
  await fs.cp(
    path.resolve(process.cwd(), 'agent-cognition-research', 'registries'),
    path.join(tmp, 'agent-cognition-research', 'registries'),
    { recursive: true }
  );
  return tmp;
}

async function runCad(
  args: string[],
  options: { cwd: string; expectFailure?: boolean }
): Promise<{ stdout: string; stderr: string }> {
  const repoRoot = process.cwd();
  const distCli = path.resolve(repoRoot, 'dist', 'cli.js');
  const tsxCli = path.resolve(repoRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  try {
    await fs.access(distCli);
    if (options.expectFailure) {
      return runNodeExpectFailure([distCli, ...args], { cwd: options.cwd, timeoutMs: 30_000 });
    }
    return runNode([distCli, ...args], { cwd: options.cwd, timeoutMs: 30_000 });
  } catch {
    if (options.expectFailure) {
      return runNodeExpectFailure([tsxCli, 'src/cli.ts', ...args], {
        cwd: options.cwd,
        timeoutMs: 30_000
      });
    }
    return runNode([tsxCli, 'src/cli.ts', ...args], { cwd: options.cwd, timeoutMs: 30_000 });
  }
}

function stripContextMeta(unit: ParsedContextUnit): Omit<ParsedContextUnit, '__meta'> {
  const { __meta: _meta, ...rest } = unit;
  return rest;
}

function nextAvailableContextId(existingIds: Set<string>): string {
  for (let i = 999; i >= 900; i -= 1) {
    const id = `CTX-${String(i).padStart(3, '0')}`;
    if (!existingIds.has(id)) return id;
  }
  throw new Error('No available CTX-9xx id for test fixture');
}

async function createConflictBundle(projectRoot: string): Promise<{
  bundlePath: string;
  conflictsPath: string;
  conflictId: string;
  incomingStatement: string;
  newId: string;
}> {
  const contextStore = new ContextStore({ rootDir: path.join(projectRoot, 'Context') });
  const units = await contextStore.list();
  const base = units[0];
  if (!base) throw new Error('Fixture must contain at least one context unit');
  const existingIds = new Set(units.map((unit) => unit.id));
  const newId = nextAvailableContextId(existingIds);
  const incomingStatement = `${base.statement} [incoming override]`;
  const incomingConflict = {
    ...stripContextMeta(base),
    statement: incomingStatement
  };
  const incomingAdd = {
    ...stripContextMeta(base),
    id: newId,
    statement: 'Bundle-introduced context unit for conflict strategy validation.'
  };
  const payload = {
    schema_version: 1,
    generated_at: new Date().toISOString(),
    context_units: [incomingConflict, incomingAdd],
    goals: [],
    decisions: [],
    components: [],
    iterations: []
  };
  const bundlePath = path.join(projectRoot, 'bundle-conflicts.json');
  const conflictsPath = path.join(projectRoot, 'bundle-conflicts-report.json');
  await fs.writeFile(bundlePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  return {
    bundlePath,
    conflictsPath,
    conflictId: base.id,
    incomingStatement,
    newId
  };
}

function nextAvailableInvariantId(existingIds: Set<string>): string {
  for (let i = 999; i >= 900; i -= 1) {
    const id = `INV-${String(i).padStart(3, '0')}`;
    if (!existingIds.has(id)) return id;
  }
  throw new Error('No available INV-9xx id for test fixture');
}

async function createInvariantConflictBundle(projectRoot: string): Promise<{
  bundlePath: string;
  conflictsPath: string;
  conflictId: string;
  incomingInformalStatement: string;
  newId: string;
}> {
  const invariantStore = new InvariantStore({
    registryPath: path.join(projectRoot, 'agent-cognition-research', 'registries', 'invariants_registry.md')
  });
  const invariants = await invariantStore.list();
  const base = invariants[0];
  if (!base) throw new Error('Fixture must contain at least one invariant entry');

  const existingIds = new Set(invariants.map((inv) => inv.id));
  const newId = nextAvailableInvariantId(existingIds);
  const incomingInformalStatement = `${base.statement.informal} [incoming override]`;
  const incomingConflict: InvariantEntry = {
    ...base,
    statement: { ...base.statement, informal: incomingInformalStatement }
  };
  const incomingAdd: InvariantEntry = {
    ...base,
    id: newId,
    name: 'Bundle-introduced invariant for conflict strategy validation.'
  };
  const payload = {
    schema_version: 1,
    generated_at: new Date().toISOString(),
    context_units: [],
    goals: [],
    invariants: [incomingConflict, incomingAdd],
    decisions: [],
    components: [],
    iterations: []
  };
  const bundlePath = path.join(projectRoot, 'bundle-invariant-conflicts.json');
  const conflictsPath = path.join(projectRoot, 'bundle-invariant-conflicts-report.json');
  await fs.writeFile(bundlePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  return {
    bundlePath,
    conflictsPath,
    conflictId: base.id,
    incomingInformalStatement,
    newId
  };
}

describe.sequential('bundle import conflicts', () => {
  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('writes structured conflict report and fails by default', async () => {
    const projectRoot = await makeFixtureProject();
    const fixture = await createConflictBundle(projectRoot);

    const result = await runCad(
      [
        'bundle',
        'import',
        '--from',
        fixture.bundlePath,
        '--conflicts-out',
        fixture.conflictsPath
      ],
      { cwd: projectRoot, expectFailure: true }
    );
    expect(result.stderr).toContain('Conflicts detected');

    const report = JSON.parse(await fs.readFile(fixture.conflictsPath, 'utf8')) as {
      conflict_count: number;
      conflicts: Array<{ id: string; diff: unknown[]; local_normalized: unknown; incoming_normalized: unknown }>;
    };
    expect(report.conflict_count).toBeGreaterThan(0);
    const conflict = report.conflicts.find((entry) => entry.id === fixture.conflictId);
    expect(conflict).toBeTruthy();
    expect(conflict?.diff.length).toBeGreaterThan(0);
    expect(conflict?.local_normalized).toBeTruthy();
    expect(conflict?.incoming_normalized).toBeTruthy();

    const store = new ContextStore({ rootDir: path.join(projectRoot, 'Context') });
    const units = await store.list();
    expect(units.some((unit) => unit.id === fixture.newId)).toBe(false);
  }, 25_000);

  it('keep-local imports non-conflicting entries and preserves local conflicts', async () => {
    const projectRoot = await makeFixtureProject();
    const fixture = await createConflictBundle(projectRoot);
    const store = new ContextStore({ rootDir: path.join(projectRoot, 'Context') });
    const before = await store.get(fixture.conflictId);
    expect(before).toBeTruthy();

    await runCad(
      [
        'bundle',
        'import',
        '--from',
        fixture.bundlePath,
        '--on-conflict',
        'keep-local',
        '--conflicts-out',
        fixture.conflictsPath
      ],
      { cwd: projectRoot }
    );

    const afterConflict = await store.get(fixture.conflictId);
    const added = await store.get(fixture.newId);
    expect(afterConflict?.statement).toBe(before?.statement);
    expect(afterConflict?.statement).not.toBe(fixture.incomingStatement);
    expect(added?.statement).toContain('Bundle-introduced context unit');
  }, 25_000);

  it('keep-incoming overwrites conflicts deterministically', async () => {
    const projectRoot = await makeFixtureProject();
    const fixture = await createConflictBundle(projectRoot);
    const store = new ContextStore({ rootDir: path.join(projectRoot, 'Context') });

    await runCad(
      [
        'bundle',
        'import',
        '--from',
        fixture.bundlePath,
        '--on-conflict',
        'keep-incoming',
        '--conflicts-out',
        fixture.conflictsPath
      ],
      { cwd: projectRoot }
    );

    const afterConflict = await store.get(fixture.conflictId);
    const added = await store.get(fixture.newId);
    expect(afterConflict?.statement).toBe(fixture.incomingStatement);
    expect(added?.statement).toContain('Bundle-introduced context unit');
  }, 25_000);

  it('dry-run keeps stores unchanged while still producing conflict report', async () => {
    const projectRoot = await makeFixtureProject();
    const fixture = await createConflictBundle(projectRoot);
    const store = new ContextStore({ rootDir: path.join(projectRoot, 'Context') });
    const beforeConflict = await store.get(fixture.conflictId);

    await runCad(
      [
        'bundle',
        'import',
        '--from',
        fixture.bundlePath,
        '--conflict-strategy',
        'keep-incoming',
        '--dry-run',
        '--conflicts-out',
        fixture.conflictsPath
      ],
      { cwd: projectRoot }
    );

    const afterConflict = await store.get(fixture.conflictId);
    const added = await store.get(fixture.newId);
    expect(afterConflict?.statement).toBe(beforeConflict?.statement);
    expect(added).toBeUndefined();

    const report = JSON.parse(await fs.readFile(fixture.conflictsPath, 'utf8')) as {
      conflict_count: number;
    };
    expect(report.conflict_count).toBeGreaterThan(0);
  }, 25_000);

  it('bundle diff reports conflicts without mutating stores', async () => {
    const projectRoot = await makeFixtureProject();
    const fixture = await createConflictBundle(projectRoot);
    const store = new ContextStore({ rootDir: path.join(projectRoot, 'Context') });
    const beforeConflict = await store.get(fixture.conflictId);

    const result = await runCad(
      ['bundle', 'diff', '--from', fixture.bundlePath, '--out', fixture.conflictsPath, '--json'],
      { cwd: projectRoot }
    );
    const stdout = JSON.parse(result.stdout) as { conflict_count: number };
    expect(stdout.conflict_count).toBeGreaterThan(0);

    const report = JSON.parse(await fs.readFile(fixture.conflictsPath, 'utf8')) as {
      conflict_count: number;
    };
    expect(report.conflict_count).toBeGreaterThan(0);

    const afterConflict = await store.get(fixture.conflictId);
    const added = await store.get(fixture.newId);
    expect(afterConflict?.statement).toBe(beforeConflict?.statement);
    expect(added).toBeUndefined();
  }, 25_000);

  it('imports invariants with conflict strategies and reports diffs', async () => {
    const projectRoot = await makeFixtureProject();
    const fixture = await createInvariantConflictBundle(projectRoot);
    const store = new InvariantStore({
      registryPath: path.join(
        projectRoot,
        'agent-cognition-research',
        'registries',
        'invariants_registry.md'
      )
    });
    const before = await store.get(fixture.conflictId);
    expect(before).toBeTruthy();

    const failed = await runCad(
      [
        'bundle',
        'import',
        '--from',
        fixture.bundlePath,
        '--conflicts-out',
        fixture.conflictsPath
      ],
      { cwd: projectRoot, expectFailure: true }
    );
    expect(failed.stderr).toContain('Conflicts detected');

    const report = JSON.parse(await fs.readFile(fixture.conflictsPath, 'utf8')) as {
      conflict_count: number;
      conflicts: Array<{ store: string; id: string; diff: unknown[] }>;
    };
    expect(report.conflict_count).toBeGreaterThan(0);
    expect(report.conflicts.some((entry) => entry.store === 'invariants' && entry.id === fixture.conflictId)).toBe(true);

    await runCad(
      [
        'bundle',
        'import',
        '--from',
        fixture.bundlePath,
        '--conflict-strategy',
        'keep-incoming'
      ],
      { cwd: projectRoot }
    );

    const afterConflict = await store.get(fixture.conflictId);
    const added = await store.get(fixture.newId);
    expect(afterConflict?.statement.informal).toBe(fixture.incomingInformalStatement);
    expect(added?.name).toContain('Bundle-introduced invariant');
  }, 30_000);
});
