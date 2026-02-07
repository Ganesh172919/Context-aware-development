import { Command } from 'commander';
/** Invariant Guardian CLI implementation (see module docstring below). */
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { ContextStore } from '../context-engine/contextStore.js';
import { renderContextIndexMarkdown } from '../context-engine/indexRenderer.js';
import { DecisionHistoryStore } from '../decision-recorder/decisionHistoryStore.js';
import { GoalStore } from '../goal-tracker/goalStore.js';
import { ComponentStore } from '../component-registry/componentStore.js';
import { InvariantStore } from '../invariant-guardian/invariantStore.js';
import { IterationStore } from '../iteration-memory/iterationStore.js';
import { renderIterationIndexMarkdown } from '../iteration-memory/indexRenderer.js';
import { stringifyYaml } from '../shared/yamlFile.js';

/**
 * `cad inv` + `cad check` — Invariant Guardian.
 *
 * This module implements the repository’s primary “health gate”:
 * - schemas are valid,
 * - registries are parseable,
 * - generated indexes are up-to-date,
 * - cross-store invariants hold.
 *
 * `cad check` is a convenience alias for `cad inv check`.
 *
 * References:
 * - Safe editing rules / failure modes: `docs/EDGE_CASES.md`
 * - Reproducibility procedure: `docs/REPRODUCIBILITY.md`
 */

type CheckResult = { name: string; ok: boolean; details?: string };

async function checkContextIndex(storeRoot: string): Promise<CheckResult> {
  const store = new ContextStore({ rootDir: storeRoot });
  const units = await store.list();
  const expected = renderContextIndexMarkdown(units, { rootDir: storeRoot }).trimEnd();
  const indexPath = path.join(storeRoot, 'index.md');
  let actual: string;
  try {
    actual = (await fs.readFile(indexPath, 'utf8')).trimEnd();
  } catch {
    return {
      name: 'Context index exists',
      ok: false,
      details: `Missing ${path.relative(process.cwd(), indexPath)}`
    };
  }
  if (actual !== expected) {
    return {
      name: 'Context index up-to-date',
      ok: false,
      details: 'Run `cad ctx index` to regenerate Context/index.md'
    };
  }
  return { name: 'Context index up-to-date', ok: true };
}

async function checkIterationIndex(storeRoot: string): Promise<CheckResult> {
  const store = new IterationStore({ rootDir: storeRoot });
  const records = await store.list();
  const expected = renderIterationIndexMarkdown(records, { rootDir: storeRoot }).trimEnd();
  const indexPath = path.join(store.rootDir, 'index.md');
  let actual: string;
  try {
    actual = (await fs.readFile(indexPath, 'utf8')).trimEnd();
  } catch {
    return {
      name: 'Iteration index exists',
      ok: false,
      details: `Missing ${path.relative(process.cwd(), indexPath)}`
    };
  }
  if (actual !== expected) {
    return {
      name: 'Iteration index up-to-date',
      ok: false,
      details: 'Run `cad iter index` to regenerate Iterations/index.md'
    };
  }
  return { name: 'Iteration index up-to-date', ok: true };
}

export async function runInvariantCheck(options: { json?: boolean }): Promise<void> {
  const results: CheckResult[] = [];

  const invStore = new InvariantStore();
  const invRes = await invStore.validate();
  const invCheck: CheckResult = { name: 'Invariants registry parseable', ok: invRes.ok };
  if (!invRes.ok) invCheck.details = invRes.errors.join('; ');
  results.push(invCheck);

  const ctxStore = new ContextStore({ rootDir: path.resolve(process.cwd(), 'Context') });
  const ctxRes = await ctxStore.validate();
  const ctxCheck: CheckResult = { name: 'Context units valid', ok: ctxRes.ok };
  if (!ctxRes.ok) ctxCheck.details = ctxRes.errors.join('; ');
  results.push(ctxCheck);

  results.push(await checkContextIndex(path.resolve(process.cwd(), 'Context')));

  const goalStore = new GoalStore();
  const goalRes = await goalStore.validate();
  const goalCheck: CheckResult = { name: 'Goals registry valid (INV-002)', ok: goalRes.ok };
  if (!goalRes.ok) goalCheck.details = goalRes.errors.join('; ');
  results.push(goalCheck);

  const decisionStore = new DecisionHistoryStore();
  const decRes = await decisionStore.validate();
  const decCheck: CheckResult = { name: 'Decision history valid', ok: decRes.ok };
  if (!decRes.ok) decCheck.details = decRes.errors.join('; ');
  results.push(decCheck);

  const componentStore = new ComponentStore();
  const compRes = await componentStore.validate();
  const compCheck: CheckResult = { name: 'Component registry valid', ok: compRes.ok };
  if (!compRes.ok) compCheck.details = compRes.errors.join('; ');
  results.push(compCheck);

  const iterStore = new IterationStore();
  const iterRes = await iterStore.validate();
  const iterCheck: CheckResult = { name: 'Iteration records valid', ok: iterRes.ok };
  if (!iterRes.ok) iterCheck.details = iterRes.errors.join('; ');
  results.push(iterCheck);

  results.push(await checkIterationIndex(path.resolve(process.cwd(), 'Iterations')));

  const ok = results.every((r) => r.ok);

  if (options.json) {
    process.stdout.write(`${JSON.stringify({ ok, results }, null, 2)}\n`);
    if (!ok) process.exitCode = 1;
    return;
  }

  for (const r of results) {
    process.stdout.write(
      `${r.ok ? 'OK' : 'FAIL'}\t${r.name}${r.details ? ` - ${r.details}` : ''}\n`
    );
  }
  if (!ok) process.exitCode = 1;
}

export function createInvariantCommands(): Command {
  const cmd = new Command('inv').description('Invariant Guardian (validation + checks)');

  cmd
    .command('list')
    .description('List invariants')
    .option(
      '--file <path>',
      'Invariants registry path (default: agent-cognition-research/registries/invariants_registry.md)'
    )
    .option('--json', 'Output as JSON')
    .action(async (options: { file?: string; json?: boolean }) => {
      const store = new InvariantStore(options.file ? { registryPath: options.file } : undefined);
      const invariants = await store.list();
      if (options.json) {
        process.stdout.write(`${JSON.stringify(invariants, null, 2)}\n`);
        return;
      }
      for (const inv of invariants) {
        process.stdout.write(
          `${inv.id}\t${inv.category}\t${inv.violation.severity}\t${inv.name}\n`
        );
      }
    });

  cmd
    .command('get')
    .description('Get an invariant by id')
    .argument('<id>', 'Invariant id (e.g., INV-002)')
    .option(
      '--file <path>',
      'Invariants registry path (default: agent-cognition-research/registries/invariants_registry.md)'
    )
    .option('--json', 'Output as JSON')
    .action(async (id: string, options: { file?: string; json?: boolean }) => {
      const store = new InvariantStore(options.file ? { registryPath: options.file } : undefined);
      const inv = await store.get(id);
      if (!inv) {
        process.stderr.write(`Not found: ${id}\n`);
        process.exitCode = 1;
        return;
      }
      if (options.json) {
        process.stdout.write(`${JSON.stringify(inv, null, 2)}\n`);
        return;
      }
      process.stdout.write(`${stringifyYaml(inv)}\n`);
    });

  cmd
    .command('validate')
    .description('Validate invariants registry schema + uniqueness')
    .option(
      '--file <path>',
      'Invariants registry path (default: agent-cognition-research/registries/invariants_registry.md)'
    )
    .action(async (options: { file?: string }) => {
      const store = new InvariantStore(options.file ? { registryPath: options.file } : undefined);
      const { ok, errors } = await store.validate();
      if (ok) {
        process.stdout.write('OK\n');
        return;
      }
      process.stderr.write(`Validation failed (${errors.length} issues)\n`);
      for (const err of errors) process.stderr.write(`- ${err}\n`);
      process.exitCode = 1;
    });

  cmd
    .command('check')
    .description('Run automated invariant-related checks (local)')
    .option('--json', 'Output as JSON')
    .action(async (options: { json?: boolean }) => {
      await runInvariantCheck(options);
    });

  return cmd;
}
