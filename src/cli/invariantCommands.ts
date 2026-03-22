import { Command } from 'commander';
/** Invariant Guardian CLI implementation (see module docstring below). */
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { checkCoreModuleBoundaries } from '../architecture/moduleBoundaryCheck.js';
import { ContextStore } from '../context-engine/contextStore.js';
import { ContextUnitSchema } from '../context-engine/contextUnitSchema.js';
import { renderContextIndexMarkdown } from '../context-engine/indexRenderer.js';
import { DecisionHistoryStore } from '../decision-recorder/decisionHistoryStore.js';
import { DecisionEntrySchema } from '../decision-recorder/decisionSchema.js';
import { GoalStore } from '../goal-tracker/goalStore.js';
import { GoalEntrySchema } from '../goal-tracker/goalSchema.js';
import { ComponentStore } from '../component-registry/componentStore.js';
import { ComponentEntrySchema } from '../component-registry/componentSchema.js';
import { auditComponentCoverage } from '../component-registry/componentIntelligence.js';
import { InvariantStore } from '../invariant-guardian/invariantStore.js';
import { InvariantEntrySchema } from '../invariant-guardian/invariantSchema.js';
import { IterationStore } from '../iteration-memory/iterationStore.js';
import { renderIterationIndexMarkdown } from '../iteration-memory/indexRenderer.js';
import { IterationSchema } from '../iteration-memory/iterationSchema.js';
import { loadStoreSnapshot, type StoreSnapshotPayload } from '../runtime/storeCache.js';
import { resolveProjectLayout, resolvePathFromProjectRoot } from '../runtime/projectLayout.js';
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

async function checkContextIndex(
  projectRoot: string,
  storeRoot: string,
  units: StoreSnapshotPayload['context_units']
): Promise<CheckResult> {
  const expected = renderContextIndexMarkdown(units, { rootDir: storeRoot }).trimEnd();
  const indexPath = path.join(storeRoot, 'index.md');
  let actual: string;
  try {
    actual = (await fs.readFile(indexPath, 'utf8')).trimEnd();
  } catch {
    return {
      name: 'Context index exists',
      ok: false,
      details: `Missing ${path.relative(projectRoot, indexPath)}`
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

async function checkIterationIndex(
  projectRoot: string,
  storeRoot: string,
  records: StoreSnapshotPayload['iterations']
): Promise<CheckResult> {
  const expected = renderIterationIndexMarkdown(records, { rootDir: storeRoot }).trimEnd();
  const indexPath = path.join(storeRoot, 'index.md');
  let actual: string;
  try {
    actual = (await fs.readFile(indexPath, 'utf8')).trimEnd();
  } catch {
    return {
      name: 'Iteration index exists',
      ok: false,
      details: `Missing ${path.relative(projectRoot, indexPath)}`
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

function checkIterationLinkIntegrity(options: {
  iterations: Array<{
    id: string;
    goals_served: string[];
    decisions_created: string[];
    components_touched: string[];
    context_updated: string[];
  }>;
  goals: Array<{ id: string }>;
  decisions: Array<{ id: string }>;
  components: Array<{ id: string }>;
  contextUnits: Array<{ id: string }>;
}): CheckResult {
  const goalIds = new Set(options.goals.map((g) => g.id));
  const decisionIds = new Set(options.decisions.map((d) => d.id));
  const componentIds = new Set(options.components.map((c) => c.id));
  const contextIds = new Set(options.contextUnits.map((c) => c.id));

  const errors: string[] = [];
  for (const iter of options.iterations) {
    for (const id of iter.goals_served) {
      if (!goalIds.has(id)) errors.push(`${iter.id} references missing goal ${id}`);
    }
    for (const id of iter.decisions_created) {
      if (!decisionIds.has(id)) errors.push(`${iter.id} references missing decision ${id}`);
    }
    for (const id of iter.components_touched) {
      if (!componentIds.has(id)) errors.push(`${iter.id} references missing component ${id}`);
    }
    for (const id of iter.context_updated) {
      if (!contextIds.has(id)) errors.push(`${iter.id} references missing context ${id}`);
    }
  }

  const result: CheckResult = {
    name: 'Iteration link integrity',
    ok: errors.length === 0
  };
  if (errors.length > 0) result.details = summarizeList(errors, 8);
  return result;
}

function summarizeList(items: string[], maxItems: number): string {
  if (items.length <= maxItems) return items.join('; ');
  const head = items.slice(0, maxItems).join('; ');
  return `${head}; +${items.length - maxItems} more`;
}

function errorsToCheckResult(name: string, errors: string[]): CheckResult {
  return {
    name,
    ok: errors.length === 0,
    ...(errors.length > 0 ? { details: summarizeList(errors, 8) } : {})
  };
}

function validateInvariants(invariants: unknown[]): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  for (const item of invariants) {
    const parsed = InvariantEntrySchema.safeParse(item);
    if (!parsed.success) {
      errors.push(parsed.error.message);
      continue;
    }
    const id = parsed.data.id;
    if (ids.has(id)) errors.push(`Duplicate invariant id: ${id}`);
    ids.add(id);
  }
  return errors;
}

function validateContextUnits(units: unknown[]): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  for (const item of units) {
    const parsed = ContextUnitSchema.safeParse(item);
    if (!parsed.success) {
      errors.push(parsed.error.message);
      continue;
    }
    const id = parsed.data.id;
    if (ids.has(id)) errors.push(`Duplicate context id: ${id}`);
    ids.add(id);
  }
  return errors;
}

function validateGoals(goals: unknown[]): string[] {
  const errors: string[] = [];
  const parsedGoals = goals
    .map((item) => GoalEntrySchema.safeParse(item))
    .filter(
      (result): result is { success: true; data: ReturnType<typeof GoalEntrySchema.parse> } => {
        if (!result.success) errors.push(result.error.message);
        return result.success;
      }
    )
    .map((result) => result.data);

  const ids = new Set<string>();
  for (const goal of parsedGoals) {
    if (ids.has(goal.id)) errors.push(`Duplicate goal id: ${goal.id}`);
    ids.add(goal.id);
  }

  const primaryGoals = parsedGoals.filter((g) => g.level === 'primary');
  if (primaryGoals.length === 0) errors.push('No primary goal found.');
  const activePrimary = parsedGoals.filter((g) => g.level === 'primary' && g.status === 'active');
  if (activePrimary.length > 1) {
    errors.push(
      `Multiple active primary goals found: ${activePrimary.map((g) => g.id).join(', ')}`
    );
  }

  const byId = new Map(parsedGoals.map((g) => [g.id, g]));
  for (const goal of parsedGoals) {
    if (goal.level === 'primary') continue;
    if (typeof goal.parent_goal === 'string' && !byId.has(goal.parent_goal)) {
      errors.push(`${goal.id} parent_goal not found: ${goal.parent_goal}`);
    }
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();
  const reachesPrimary = (id: string): boolean => {
    if (visiting.has(id)) {
      errors.push(`Goal hierarchy cycle detected at ${id}`);
      return false;
    }
    if (visited.has(id)) return true;
    visiting.add(id);
    const node = byId.get(id);
    if (!node) return false;
    if (node.level === 'primary') {
      visiting.delete(id);
      visited.add(id);
      return true;
    }
    const parent = node.parent_goal;
    if (typeof parent !== 'string') {
      visiting.delete(id);
      visited.add(id);
      return false;
    }
    const ok = reachesPrimary(parent);
    visiting.delete(id);
    visited.add(id);
    return ok;
  };

  for (const goal of parsedGoals) {
    if (goal.level === 'secondary' && !reachesPrimary(goal.id)) {
      errors.push(`${goal.id} (secondary) does not serve any primary goal via parent_goal chain.`);
    }
  }

  return errors;
}

function validateDecisions(decisions: unknown[]): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  for (const item of decisions) {
    const parsed = DecisionEntrySchema.safeParse(item);
    if (!parsed.success) {
      errors.push(parsed.error.message);
      continue;
    }
    const id = parsed.data.id;
    if (ids.has(id)) errors.push(`Duplicate decision id: ${id}`);
    ids.add(id);
  }
  return errors;
}

function validateComponents(components: unknown[]): string[] {
  const errors: string[] = [];
  const parsedComponents = components
    .map((item) => ComponentEntrySchema.safeParse(item))
    .filter(
      (
        result
      ): result is { success: true; data: ReturnType<typeof ComponentEntrySchema.parse> } => {
        if (!result.success) errors.push(result.error.message);
        return result.success;
      }
    )
    .map((result) => result.data);

  const ids = new Set<string>();
  for (const c of parsedComponents) {
    if (ids.has(c.id)) errors.push(`Duplicate component id: ${c.id}`);
    ids.add(c.id);
  }

  const sectionOfStatus = (
    status: (typeof parsedComponents)[number]['status']
  ): 'active' | 'proposed' | 'deprecated' => {
    if (status === 'proposed') return 'proposed';
    if (status === 'deprecated' || status === 'archived') return 'deprecated';
    return 'active';
  };

  for (const c of parsedComponents) {
    const expectedSection = sectionOfStatus(c.status);
    if (expectedSection === 'active' && ['proposed', 'deprecated', 'archived'].includes(c.status)) {
      errors.push(`${c.id} status ${c.status} must not be in Active Components section.`);
    }
    if (expectedSection === 'proposed' && c.status !== 'proposed') {
      errors.push(`${c.id} status ${c.status} must be in Proposed Components section.`);
    }
    if (expectedSection === 'deprecated' && c.status !== 'deprecated' && c.status !== 'archived') {
      errors.push(`${c.id} status ${c.status} must be in Deprecated Components section.`);
    }
  }

  const byId = new Map(parsedComponents.map((c) => [c.id, c]));
  for (const c of parsedComponents) {
    if (c.relationships.dependencies.includes(c.id)) {
      errors.push(`${c.id} lists itself as a dependency.`);
    }
    if (c.relationships.dependents.includes(c.id)) {
      errors.push(`${c.id} lists itself as a dependent.`);
    }
    for (const dep of c.relationships.dependencies) {
      const target = byId.get(dep);
      if (!target) {
        errors.push(`${c.id} depends on missing component: ${dep}`);
        continue;
      }
      if (!target.relationships.dependents.includes(c.id)) {
        errors.push(`${c.id} depends on ${dep} but ${dep} does not list ${c.id} as a dependent.`);
      }
      if (c.stability === 'stable' && !['stable', 'frozen'].includes(target.stability)) {
        errors.push(`${c.id} is stable but depends on ${dep} (${target.stability}).`);
      }
    }
    for (const dep of c.relationships.dependents) {
      const target = byId.get(dep);
      if (!target) {
        errors.push(`${c.id} has missing dependent: ${dep}`);
        continue;
      }
      if (!target.relationships.dependencies.includes(c.id)) {
        errors.push(
          `${c.id} lists ${dep} as a dependent but ${dep} does not list ${c.id} as a dependency.`
        );
      }
    }
  }

  return errors;
}

function validateIterations(iterations: unknown[]): string[] {
  const errors: string[] = [];
  const parsedIterations = iterations
    .map((item) => IterationSchema.safeParse(item))
    .filter(
      (result): result is { success: true; data: ReturnType<typeof IterationSchema.parse> } => {
        if (!result.success) errors.push(result.error.message);
        return result.success;
      }
    )
    .map((result) => result.data);
  const ids = new Set<string>();
  for (const iter of parsedIterations) {
    if (ids.has(iter.id)) errors.push(`Duplicate iteration id: ${iter.id}`);
    ids.add(iter.id);
  }
  const active = parsedIterations.filter((iter) => iter.status === 'in_progress');
  if (active.length > 1) {
    errors.push(`Multiple in_progress iterations: ${active.map((iter) => iter.id).join(', ')}`);
  }
  return errors;
}

async function loadStoresDirectly(layout: {
  projectRoot: string;
  contextRoot: string;
  iterationsRoot: string;
  registriesRoot: string;
}): Promise<{
  payload: StoreSnapshotPayload;
  loadErrors: Partial<Record<keyof StoreSnapshotPayload, string>>;
}> {
  const contextStore = new ContextStore({ rootDir: layout.contextRoot });
  const goalStore = new GoalStore({
    registryPath: path.join(layout.registriesRoot, 'goals_registry.md')
  });
  const decisionStore = new DecisionHistoryStore({
    historyPath: path.join(layout.registriesRoot, 'decision_history.md')
  });
  const invariantStore = new InvariantStore({
    registryPath: path.join(layout.registriesRoot, 'invariants_registry.md')
  });
  const componentStore = new ComponentStore({
    registryPath: path.join(layout.registriesRoot, 'component_registry.md')
  });
  const iterationStore = new IterationStore({ rootDir: layout.iterationsRoot });

  const payload: StoreSnapshotPayload = {
    context_units: [],
    goals: [],
    decisions: [],
    invariants: [],
    components: [],
    iterations: []
  };
  const loadErrors: Partial<Record<keyof StoreSnapshotPayload, string>> = {};

  const loaders: Array<Promise<void>> = [
    contextStore
      .list()
      .then((value) => {
        payload.context_units = value;
      })
      .catch((err) => {
        loadErrors.context_units = err instanceof Error ? err.message : String(err);
      }),
    goalStore
      .list()
      .then((value) => {
        payload.goals = value;
      })
      .catch((err) => {
        loadErrors.goals = err instanceof Error ? err.message : String(err);
      }),
    decisionStore
      .list()
      .then((value) => {
        payload.decisions = value;
      })
      .catch((err) => {
        loadErrors.decisions = err instanceof Error ? err.message : String(err);
      }),
    invariantStore
      .list()
      .then((value) => {
        payload.invariants = value;
      })
      .catch((err) => {
        loadErrors.invariants = err instanceof Error ? err.message : String(err);
      }),
    componentStore
      .list()
      .then((value) => {
        payload.components = value;
      })
      .catch((err) => {
        loadErrors.components = err instanceof Error ? err.message : String(err);
      }),
    iterationStore
      .list()
      .then((value) => {
        payload.iterations = value;
      })
      .catch((err) => {
        loadErrors.iterations = err instanceof Error ? err.message : String(err);
      })
  ];
  await Promise.all(loaders);
  return { payload, loadErrors };
}

export async function collectInvariantCheckResults(options?: {
  useCache?: boolean;
}): Promise<{ ok: boolean; results: CheckResult[]; cache_hit: boolean }> {
  const results: CheckResult[] = [];
  const layout = await resolveProjectLayout();
  const projectRoot = layout.projectRoot;
  const contextRoot = layout.contextRoot;
  const iterationRoot = layout.iterationsRoot;

  let payload: StoreSnapshotPayload | undefined;
  let loadErrors: Partial<Record<keyof StoreSnapshotPayload, string>> = {};
  let cacheHit = false;

  if (options?.useCache !== false) {
    try {
      const cached = await loadStoreSnapshot({
        projectRoot,
        ...(layout.manifest ? { storeRoots: layout.manifest.stores } : {})
      });
      payload = cached.snapshot.payload;
      cacheHit = cached.cacheHit;
    } catch {
      // Fall back to direct reads.
    }
  }

  if (!payload) {
    const direct = await loadStoresDirectly(layout);
    payload = direct.payload;
    loadErrors = direct.loadErrors;
    cacheHit = false;
  }

  const invariantErrors = loadErrors.invariants
    ? [loadErrors.invariants]
    : validateInvariants(payload.invariants);
  const contextErrors = loadErrors.context_units
    ? [loadErrors.context_units]
    : validateContextUnits(payload.context_units);
  const goalErrors = loadErrors.goals ? [loadErrors.goals] : validateGoals(payload.goals);
  const decisionErrors = loadErrors.decisions
    ? [loadErrors.decisions]
    : validateDecisions(payload.decisions);
  const componentErrors = loadErrors.components
    ? [loadErrors.components]
    : validateComponents(payload.components);
  const iterationErrors = loadErrors.iterations
    ? [loadErrors.iterations]
    : validateIterations(payload.iterations);

  results.push(errorsToCheckResult('Invariants registry parseable', invariantErrors));
  results.push(errorsToCheckResult('Context units valid', contextErrors));

  if (!loadErrors.context_units) {
    results.push(await checkContextIndex(projectRoot, contextRoot, payload.context_units));
  } else {
    results.push({
      name: 'Context index up-to-date',
      ok: false,
      details: 'Skipped because context units failed validation'
    });
  }

  results.push(errorsToCheckResult('Goals registry valid (INV-002)', goalErrors));
  results.push(errorsToCheckResult('Decision history valid', decisionErrors));
  results.push(errorsToCheckResult('Component registry valid', componentErrors));
  results.push(errorsToCheckResult('Iteration records valid', iterationErrors));

  if (!loadErrors.iterations) {
    results.push(await checkIterationIndex(projectRoot, iterationRoot, payload.iterations));
  } else {
    results.push({
      name: 'Iteration index up-to-date',
      ok: false,
      details: 'Skipped because iteration records failed validation'
    });
  }

  if (
    invariantErrors.length === 0 &&
    contextErrors.length === 0 &&
    goalErrors.length === 0 &&
    decisionErrors.length === 0 &&
    componentErrors.length === 0 &&
    iterationErrors.length === 0
  ) {
    results.push(
      checkIterationLinkIntegrity({
        iterations: payload.iterations,
        goals: payload.goals,
        decisions: payload.decisions,
        components: payload.components,
        contextUnits: payload.context_units
      })
    );
  } else {
    results.push({
      name: 'Iteration link integrity',
      ok: false,
      details: 'Skipped because one or more stores failed validation'
    });
  }

  if (componentErrors.length === 0) {
    const coverage = await auditComponentCoverage(payload.components, { repoRoot: projectRoot });
    const experimentalPrefixes = ['src/agent/kernel', 'src/daemon', 'src/labs', 'src/experimental'];
    const stableUnregistered = coverage.unregistered_modules.filter(
      (modulePath) =>
        !experimentalPrefixes.some(
          (prefix) => modulePath === prefix || modulePath.startsWith(`${prefix}/`)
        )
    );
    const experimentalUnregistered = coverage.unregistered_modules.filter((modulePath) =>
      experimentalPrefixes.some(
        (prefix) => modulePath === prefix || modulePath.startsWith(`${prefix}/`)
      )
    );
    const strictCoverage = process.env.CAD_STRICT_COMPONENT_COVERAGE === '1';
    const hardFailures =
      coverage.missing_locations.length > 0 ||
      coverage.duplicate_locations.length > 0 ||
      (strictCoverage && stableUnregistered.length > 0);
    const coverageErrors: string[] = [];
    if (stableUnregistered.length > 0) {
      coverageErrors.push(
        `${
          strictCoverage ? 'blocking stable unregistered modules' : 'stable unregistered modules'
        }: ${stableUnregistered.join(', ')}`
      );
    }
    if (experimentalUnregistered.length > 0) {
      coverageErrors.push(
        `experimental warnings (${experimentalUnregistered.length}): ${experimentalUnregistered.join(', ')}`
      );
    }
    if (coverage.missing_locations.length > 0) {
      coverageErrors.push(`missing paths: ${coverage.missing_locations.join(', ')}`);
    }
    if (coverage.duplicate_locations.length > 0) {
      coverageErrors.push(`duplicate locations: ${coverage.duplicate_locations.join(', ')}`);
    }
    results.push({
      name: 'Component registry coverage (INV-003)',
      ok: !hardFailures,
      ...(coverageErrors.length > 0 ? { details: coverageErrors.join('; ') } : {})
    });
  } else {
    results.push({
      name: 'Component registry coverage (INV-003)',
      ok: false,
      details: 'Skipped because component registry failed validation'
    });
  }

  const boundaries = await checkCoreModuleBoundaries({ repoRoot: projectRoot });
  const boundaryCheck: CheckResult = {
    name: 'Core module boundaries (architectural)',
    ok: boundaries.ok
  };
  if (boundaries.violations.length > 0) {
    boundaryCheck.details = summarizeList(
      boundaries.violations.map((v) => `${v.file} imports ${v.specifier} (${v.reason})`),
      5
    );
  }
  results.push(boundaryCheck);

  return { ok: results.every((result) => result.ok), results, cache_hit: cacheHit };
}

export async function runInvariantCheck(options: { json?: boolean }): Promise<void> {
  const summary = await collectInvariantCheckResults();
  const ok = summary.ok;

  if (options.json) {
    process.stdout.write(
      `${JSON.stringify({ ok, cache_hit: summary.cache_hit, results: summary.results }, null, 2)}\n`
    );
    if (!ok) process.exitCode = 1;
    return;
  }

  for (const r of summary.results) {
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
      const layout = await resolveProjectLayout();
      const registryPath = options.file
        ? resolvePathFromProjectRoot(layout.projectRoot, options.file)
        : path.join(layout.registriesRoot, 'invariants_registry.md');
      const store = new InvariantStore({ registryPath });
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
      const layout = await resolveProjectLayout();
      const registryPath = options.file
        ? resolvePathFromProjectRoot(layout.projectRoot, options.file)
        : path.join(layout.registriesRoot, 'invariants_registry.md');
      const store = new InvariantStore({ registryPath });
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
      const layout = await resolveProjectLayout();
      const registryPath = options.file
        ? resolvePathFromProjectRoot(layout.projectRoot, options.file)
        : path.join(layout.registriesRoot, 'invariants_registry.md');
      const store = new InvariantStore({ registryPath });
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
