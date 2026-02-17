/**
 * `cad cloud` — ContextOS Cloud sync + metrics upload (MVP).
 *
 * Design goals:
 * - Keep the OSS core local-first; Cloud is an optional paid add-on.
 * - Sync uses deterministic JSON bundles (reuses `cad bundle export/import` semantics).
 * - Store credentials per-repo under `.cad/cloud.json` (gitignored).
 */
import { Command } from 'commander';
import path from 'node:path';
import process from 'node:process';
import {
  buildBundleConflictEntry,
  buildBundleConflictReport,
  normalizeBundleValue,
  type BundleConflictEntry,
  type BundleConflictStrategy
} from '../bundle/bundleDiff.js';
import {
  CadBundleSchema,
  stableStringify,
  type CadBundle,
  type CadBundleRuntime
} from '../bundle/bundleSchema.js';
import { ComponentStore } from '../component-registry/componentStore.js';
import { listContextSuggestions } from '../context-engine/contextSuggestion.js';
import { ContextStore } from '../context-engine/contextStore.js';
import { renderContextIndexMarkdown } from '../context-engine/indexRenderer.js';
import type { ParsedContextUnit } from '../context-engine/io.js';
import { DecisionHistoryStore } from '../decision-recorder/decisionHistoryStore.js';
import { GoalStore } from '../goal-tracker/goalStore.js';
import { InvariantStore } from '../invariant-guardian/invariantStore.js';
import { IterationStore } from '../iteration-memory/iterationStore.js';
import { computeMetricsSummary } from '../analytics/metrics.js';
import { buildProductMetricsSnapshot } from '../analytics/productMetricsSnapshot.js';
import { createCloudClient } from '../cloud/cloudClient.js';
import { readRetrievalFeedbackEvents } from '../runtime/feedbackStore.js';
import {
  resolveCloudSetting,
  mergeCloudConfig,
  readCloudConfig,
  writeCloudConfig
} from '../runtime/cloudConfig.js';
import { resolveProjectLayout } from '../runtime/projectLayout.js';
import { loadStoreSnapshot } from '../runtime/storeCache.js';
import { listTaskSessions, readProductivityEvents } from '../runtime/taskSession.js';

function stripContextMeta(unit: ParsedContextUnit): Omit<ParsedContextUnit, '__meta'> {
  const { __meta: _meta, ...rest } = unit;
  return rest;
}

async function writeContextIndex(storeRoot: string): Promise<void> {
  const store = new ContextStore({ rootDir: storeRoot });
  const units = await store.list();
  const indexPath = path.join(storeRoot, 'index.md');
  const markdown = renderContextIndexMarkdown(units, { rootDir: storeRoot });
  await store.writeFile(indexPath, markdown);
}

type ImportCounts = {
  added: number;
  updated: number;
  skipped: number;
  conflicts: number;
};

type StoreComparisonResult<TLocal, TIncoming extends { id: string }> = {
  additions: TIncoming[];
  incomingConflicts: Array<{ id: string; local: TLocal; incoming: TIncoming }>;
  counts: ImportCounts;
  conflicts: BundleConflictEntry[];
};

function parseConflictStrategy(raw: string | undefined): BundleConflictStrategy {
  const value = (raw ?? 'fail').trim().toLowerCase();
  if (value === 'error') return 'fail';
  if (value === 'fail' || value === 'keep-local' || value === 'keep-incoming') return value;
  throw new Error(
    `Invalid conflict strategy ${String(raw)}; expected fail|error|keep-local|keep-incoming`
  );
}

function compareStoreEntries<
  TLocal extends { id: string },
  TIncoming extends { id: string }
>(options: {
  store: BundleConflictEntry['store'];
  existing: TLocal[];
  incoming: TIncoming[];
  normalizeLocal: (entry: TLocal) => unknown;
  normalizeIncoming: (entry: TIncoming) => unknown;
}): StoreComparisonResult<TLocal, TIncoming> {
  const additions: TIncoming[] = [];
  const incomingConflicts: Array<{ id: string; local: TLocal; incoming: TIncoming }> = [];
  const conflicts: BundleConflictEntry[] = [];
  const existingById = new Map(options.existing.map((entry) => [entry.id, entry]));
  const counts: ImportCounts = { added: 0, updated: 0, skipped: 0, conflicts: 0 };

  const incomingSorted = options.incoming.slice().sort((a, b) => a.id.localeCompare(b.id));
  for (const incoming of incomingSorted) {
    const local = existingById.get(incoming.id);
    if (!local) {
      additions.push(incoming);
      counts.added += 1;
      continue;
    }

    const localNormalized = normalizeBundleValue(options.normalizeLocal(local));
    const incomingNormalized = normalizeBundleValue(options.normalizeIncoming(incoming));
    if (stableStringify(localNormalized) === stableStringify(incomingNormalized)) {
      counts.skipped += 1;
      continue;
    }

    counts.conflicts += 1;
    incomingConflicts.push({ id: incoming.id, local, incoming });
    conflicts.push(
      buildBundleConflictEntry({
        store: options.store,
        id: incoming.id,
        local: localNormalized,
        incoming: incomingNormalized
      })
    );
  }

  return { additions, incomingConflicts, counts, conflicts };
}

async function buildLocalBundle(options: {
  includeRuntime?: boolean;
  includeSuggestions?: boolean;
}): Promise<{
  layout: Awaited<ReturnType<typeof resolveProjectLayout>>;
  bundle: CadBundle;
  json: string;
}> {
  const layout = await resolveProjectLayout();
  if (options.includeSuggestions && !options.includeRuntime) {
    throw new Error('--include-suggestions requires --include-runtime');
  }

  const ctxStore = new ContextStore({ rootDir: layout.contextRoot });
  const goalStore = new GoalStore({
    registryPath: path.join(layout.registriesRoot, 'goals_registry.md')
  });
  const invariantStore = new InvariantStore({
    registryPath: path.join(layout.registriesRoot, 'invariants_registry.md')
  });
  const decisionStore = new DecisionHistoryStore({
    historyPath: path.join(layout.registriesRoot, 'decision_history.md')
  });
  const componentStore = new ComponentStore({
    registryPath: path.join(layout.registriesRoot, 'component_registry.md')
  });
  const iterationStore = new IterationStore({ rootDir: layout.iterationsRoot });

  const [contextUnits, goals, invariants, decisions, components, iterations] = await Promise.all([
    ctxStore.list(),
    goalStore.list(),
    invariantStore.list(),
    decisionStore.list(),
    componentStore.list(),
    iterationStore.list()
  ]);

  let runtime: CadBundleRuntime | undefined;
  if (options.includeRuntime) {
    const [feedbackEvents, productivityEvents, taskSessions, suggestions] = await Promise.all([
      readRetrievalFeedbackEvents({ projectRoot: layout.projectRoot }).catch(() => []),
      readProductivityEvents({ projectRoot: layout.projectRoot }).catch(() => []),
      listTaskSessions({ projectRoot: layout.projectRoot }).catch(() => []),
      options.includeSuggestions
        ? listContextSuggestions({ projectRoot: layout.projectRoot }).catch(() => [])
        : Promise.resolve(undefined)
    ]);
    runtime = {
      feedback_events: feedbackEvents,
      productivity_events: productivityEvents,
      task_sessions: taskSessions,
      ...(options.includeSuggestions && suggestions ? { suggestions } : {})
    };
  }

  const bundle: CadBundle = {
    schema_version: options.includeRuntime ? 2 : 1,
    generated_at: new Date().toISOString(),
    context_units: contextUnits.map((u) => stripContextMeta(u)),
    goals,
    invariants,
    decisions,
    components,
    iterations,
    ...(runtime ? { runtime } : {})
  };

  const json = `${JSON.stringify(bundle, null, 2)}\n`;
  return { layout, bundle, json };
}

async function applyBundleToLocalStores(options: {
  bundleJson: string;
  conflictStrategy: BundleConflictStrategy;
  dryRun?: boolean;
  index?: boolean;
}): Promise<void> {
  const layout = await resolveProjectLayout();
  let json: unknown;
  try {
    json = JSON.parse(options.bundleJson);
  } catch (err) {
    throw new Error(`Invalid bundle JSON: ${err instanceof Error ? err.message : String(err)}`);
  }
  const parsed = CadBundleSchema.safeParse(json);
  if (!parsed.success) throw new Error(String(parsed.error));
  const bundle = parsed.data;

  const ctxStore = new ContextStore({ rootDir: layout.contextRoot });
  const goalStore = new GoalStore({
    registryPath: path.join(layout.registriesRoot, 'goals_registry.md')
  });
  const invariantStore = new InvariantStore({
    registryPath: path.join(layout.registriesRoot, 'invariants_registry.md')
  });
  const decisionStore = new DecisionHistoryStore({
    historyPath: path.join(layout.registriesRoot, 'decision_history.md')
  });
  const componentStore = new ComponentStore({
    registryPath: path.join(layout.registriesRoot, 'component_registry.md')
  });
  const iterationStore = new IterationStore({ rootDir: layout.iterationsRoot });

  const [
    existingUnits,
    existingGoals,
    existingInvariants,
    existingDecisions,
    existingComponents,
    existingIterations
  ] = await Promise.all([
    ctxStore.list(),
    goalStore.list(),
    invariantStore.list(),
    decisionStore.list(),
    componentStore.list(),
    iterationStore.list()
  ]);

  const contextComparison = compareStoreEntries({
    store: 'context_units',
    existing: existingUnits,
    incoming: bundle.context_units ?? [],
    normalizeLocal: (unit) => stripContextMeta(unit),
    normalizeIncoming: (unit) => unit
  });
  const goalComparison = compareStoreEntries({
    store: 'goals',
    existing: existingGoals,
    incoming: bundle.goals ?? [],
    normalizeLocal: (goal) => goal,
    normalizeIncoming: (goal) => goal
  });
  const invariantComparison = compareStoreEntries({
    store: 'invariants',
    existing: existingInvariants,
    incoming: bundle.invariants ?? [],
    normalizeLocal: (inv) => inv,
    normalizeIncoming: (inv) => inv
  });
  const decisionComparison = compareStoreEntries({
    store: 'decisions',
    existing: existingDecisions,
    incoming: bundle.decisions ?? [],
    normalizeLocal: (decision) => decision,
    normalizeIncoming: (decision) => decision
  });
  const componentComparison = compareStoreEntries({
    store: 'components',
    existing: existingComponents,
    incoming: bundle.components ?? [],
    normalizeLocal: (component) => component,
    normalizeIncoming: (component) => component
  });
  const iterationComparison = compareStoreEntries({
    store: 'iterations',
    existing: existingIterations,
    incoming: bundle.iterations ?? [],
    normalizeLocal: (iteration) => iteration,
    normalizeIncoming: (iteration) => iteration
  });

  const report = buildBundleConflictReport({
    sourceBundle: 'cloud:latest',
    conflicts: [
      ...contextComparison.conflicts,
      ...goalComparison.conflicts,
      ...invariantComparison.conflicts,
      ...decisionComparison.conflicts,
      ...componentComparison.conflicts,
      ...iterationComparison.conflicts
    ]
  });

  if (report.conflict_count > 0 && options.conflictStrategy === 'fail') {
    process.stderr.write(`Conflicts detected (${report.conflict_count}):\n`);
    for (const conflict of report.conflicts) {
      process.stderr.write(`- ${conflict.store}: ${conflict.id}\n`);
    }
    process.exitCode = 1;
    return;
  }

  if (options.dryRun) {
    const wouldAdd =
      contextComparison.additions.length +
      goalComparison.additions.length +
      invariantComparison.additions.length +
      decisionComparison.additions.length +
      componentComparison.additions.length +
      iterationComparison.additions.length;
    const wouldUpdate =
      options.conflictStrategy === 'keep-incoming'
        ? contextComparison.incomingConflicts.length +
          goalComparison.incomingConflicts.length +
          invariantComparison.incomingConflicts.length +
          decisionComparison.incomingConflicts.length +
          componentComparison.incomingConflicts.length +
          iterationComparison.incomingConflicts.length
        : 0;
    process.stdout.write(`Dry run: ${wouldAdd} would be added, ${wouldUpdate} would be updated.\n`);
    return;
  }

  for (const entry of contextComparison.additions) {
    await ctxStore.add(entry, { idOverride: entry.id });
  }
  for (const entry of goalComparison.additions) {
    await goalStore.add(entry, { idOverride: entry.id });
  }
  for (const entry of invariantComparison.additions) {
    await invariantStore.add(entry, { idOverride: entry.id });
  }
  for (const entry of decisionComparison.additions) {
    await decisionStore.add(entry, { idOverride: entry.id });
  }
  for (const entry of componentComparison.additions) {
    await componentStore.add(entry, { idOverride: entry.id });
  }
  for (const entry of iterationComparison.additions) {
    await iterationStore.add(entry, { idOverride: entry.id });
  }

  if (options.conflictStrategy === 'keep-incoming') {
    for (const entry of contextComparison.incomingConflicts) {
      await ctxStore.update(entry.id, entry.incoming);
    }
    for (const entry of goalComparison.incomingConflicts) {
      await goalStore.update(entry.id, entry.incoming);
    }
    for (const entry of invariantComparison.incomingConflicts) {
      await invariantStore.update(entry.id, entry.incoming);
    }
    for (const entry of decisionComparison.incomingConflicts) {
      await decisionStore.update(entry.id, entry.incoming);
    }
    for (const entry of componentComparison.incomingConflicts) {
      await componentStore.update(entry.id, entry.incoming);
    }
    for (const entry of iterationComparison.incomingConflicts) {
      await iterationStore.update(entry.id, entry.incoming);
    }
  }

  if (options.index !== false) {
    const contextMutated =
      contextComparison.additions.length > 0 ||
      (options.conflictStrategy === 'keep-incoming' &&
        contextComparison.incomingConflicts.length > 0);
    const iterationMutated =
      iterationComparison.additions.length > 0 ||
      (options.conflictStrategy === 'keep-incoming' &&
        iterationComparison.incomingConflicts.length > 0);
    if (contextMutated) {
      await writeContextIndex(layout.contextRoot);
    }
    if (iterationMutated) {
      await iterationStore.writeIndex();
    }
  }
}

function maskSecret(value: string | null): string {
  if (!value) return '(unset)';
  if (value.length <= 12) return `${value.slice(0, 2)}…${value.slice(-2)}`;
  return `${value.slice(0, 6)}…${value.slice(-4)}`;
}

export function createCloudCommands(): Command {
  const cmd = new Command('cloud').description('ContextOS Cloud sync + metrics (optional)');

  cmd
    .command('status')
    .description('Show Cloud configuration for this repo')
    .action(async () => {
      const layout = await resolveProjectLayout();
      const cfg = await readCloudConfig({ projectRoot: layout.projectRoot });
      const resolved = resolveCloudSetting({ config: cfg, env: process.env });
      process.stdout.write(
        `cloud_url: ${resolved.cloudUrl ?? '(unset)'}\n` +
          `api_key: ${maskSecret(resolved.apiKey)}\n` +
          `project_id: ${resolved.projectId ?? '(unset)'}\n`
      );
    });

  cmd
    .command('login')
    .description('Set Cloud URL + API key in .cad/cloud.json (gitignored)')
    .requiredOption('--url <url>', 'Cloud base URL (e.g., http://localhost:3000)')
    .requiredOption('--api-key <key>', 'Cloud API key (or "dev" when CONTEXTOS_DEV_MODE=1)')
    .action(async (options: { url: string; apiKey: string }) => {
      const layout = await resolveProjectLayout();
      const current = await readCloudConfig({ projectRoot: layout.projectRoot });
      const next = mergeCloudConfig(current, {
        cloud_url: options.url.trim(),
        api_key: options.apiKey.trim()
      });
      await writeCloudConfig({ projectRoot: layout.projectRoot, config: next });
      process.stdout.write('Cloud credentials saved to .cad/cloud.json\n');
    });

  cmd
    .command('link')
    .description('Link this repo to a Cloud project id')
    .requiredOption('--project <id>', 'Cloud project id')
    .action(async (options: { project: string }) => {
      const layout = await resolveProjectLayout();
      const current = await readCloudConfig({ projectRoot: layout.projectRoot });
      const next = mergeCloudConfig(current, { project_id: options.project.trim() });
      await writeCloudConfig({ projectRoot: layout.projectRoot, config: next });
      process.stdout.write(`Linked repo to project ${options.project.trim()}\n`);
    });

  const project = cmd.command('project').description('Manage Cloud projects');
  project
    .command('list')
    .description('List projects visible to the API key')
    .action(async () => {
      const layout = await resolveProjectLayout();
      const cfg = await readCloudConfig({ projectRoot: layout.projectRoot });
      const resolved = resolveCloudSetting({ config: cfg, env: process.env });
      if (!resolved.cloudUrl || !resolved.apiKey) throw new Error('Run `cad cloud login` first.');
      const client = createCloudClient({ baseUrl: resolved.cloudUrl, apiKey: resolved.apiKey });
      const projects = await client.listProjects();
      for (const p of projects) {
        process.stdout.write(`${p.id}\t${p.name}\t${p.created_at}\n`);
      }
    });

  project
    .command('create')
    .description('Create a Cloud project')
    .requiredOption('--name <name>', 'Project name')
    .option('--link', 'Also link this repo to the created project')
    .action(async (options: { name: string; link?: boolean }) => {
      const layout = await resolveProjectLayout();
      const cfg = await readCloudConfig({ projectRoot: layout.projectRoot });
      const resolved = resolveCloudSetting({ config: cfg, env: process.env });
      if (!resolved.cloudUrl || !resolved.apiKey) throw new Error('Run `cad cloud login` first.');
      const client = createCloudClient({ baseUrl: resolved.cloudUrl, apiKey: resolved.apiKey });
      const created = await client.createProject(options.name.trim());
      process.stdout.write(`Created ${created.id} (${created.name})\n`);
      if (options.link) {
        const next = mergeCloudConfig(cfg, { project_id: created.id });
        await writeCloudConfig({ projectRoot: layout.projectRoot, config: next });
        process.stdout.write(`Linked repo to project ${created.id}\n`);
      }
    });

  cmd
    .command('push')
    .description('Export a bundle and upload it to Cloud')
    .option(
      '--include-runtime',
      'Include runtime logs/sessions in bundle runtime section (schema v2)'
    )
    .option(
      '--include-suggestions',
      'Include suggestions in runtime section (requires --include-runtime)'
    )
    .action(async (options: { includeRuntime?: boolean; includeSuggestions?: boolean }) => {
      const { layout, json } = await buildLocalBundle({
        ...(options.includeRuntime !== undefined ? { includeRuntime: options.includeRuntime } : {}),
        ...(options.includeSuggestions !== undefined
          ? { includeSuggestions: options.includeSuggestions }
          : {})
      });

      const cfg = await readCloudConfig({ projectRoot: layout.projectRoot });
      const resolved = resolveCloudSetting({ config: cfg, env: process.env });
      if (!resolved.cloudUrl || !resolved.apiKey || !resolved.projectId) {
        throw new Error('Missing Cloud config. Run `cad cloud login` and `cad cloud link`.');
      }
      const client = createCloudClient({ baseUrl: resolved.cloudUrl, apiKey: resolved.apiKey });
      const result = await client.uploadBundle(resolved.projectId, json);
      process.stdout.write(`Uploaded bundle hash=${result.hash} stored_at=${result.stored_at}\n`);
    });

  cmd
    .command('pull')
    .description('Download latest Cloud bundle and import into local stores')
    .option('--dry-run', 'Print what would change without writing')
    .option(
      '--conflict-strategy <strategy>',
      'Conflict strategy: fail|keep-local|keep-incoming',
      'fail'
    )
    .option(
      '--on-conflict <policy>',
      'Alias for --conflict-strategy: error|keep-local|keep-incoming'
    )
    .option('--no-index', 'Do not regenerate Context/index.md or Iterations/index.md')
    .action(
      async (options: {
        dryRun?: boolean;
        conflictStrategy?: string;
        onConflict?: string;
        index?: boolean;
      }) => {
        const layout = await resolveProjectLayout();
        const cfg = await readCloudConfig({ projectRoot: layout.projectRoot });
        const resolved = resolveCloudSetting({ config: cfg, env: process.env });
        if (!resolved.cloudUrl || !resolved.apiKey || !resolved.projectId) {
          throw new Error('Missing Cloud config. Run `cad cloud login` and `cad cloud link`.');
        }
        const client = createCloudClient({ baseUrl: resolved.cloudUrl, apiKey: resolved.apiKey });
        const latest = await client.downloadLatestBundle(resolved.projectId);
        process.stdout.write(
          `Downloaded bundle${latest.hash ? ` hash=${latest.hash}` : ''} (${latest.json.length} chars)\n`
        );
        const conflictStrategy = parseConflictStrategy(
          options.onConflict ?? options.conflictStrategy
        );
        await applyBundleToLocalStores({
          bundleJson: latest.json,
          conflictStrategy,
          ...(options.dryRun !== undefined ? { dryRun: options.dryRun } : {}),
          ...(options.index !== undefined ? { index: options.index } : {})
        });
      }
    );

  const metrics = cmd.command('metrics').description('Cloud metrics ingestion');
  metrics
    .command('push')
    .description('Compute product metrics snapshot and upload to Cloud')
    .action(async () => {
      const layout = await resolveProjectLayout();
      const cfg = await readCloudConfig({ projectRoot: layout.projectRoot });
      const resolved = resolveCloudSetting({ config: cfg, env: process.env });
      if (!resolved.cloudUrl || !resolved.apiKey || !resolved.projectId) {
        throw new Error('Missing Cloud config. Run `cad cloud login` and `cad cloud link`.');
      }

      const snapshot = await loadStoreSnapshot({
        projectRoot: layout.projectRoot,
        ...(layout.manifest ? { storeRoots: layout.manifest.stores } : {})
      });
      const payload = snapshot.snapshot.payload;
      const cacheKey = snapshot.snapshot.fingerprint_key;

      const [feedbackEvents, taskSessions, productivityEvents, suggestions] = await Promise.all([
        readRetrievalFeedbackEvents({ projectRoot: layout.projectRoot }).catch(() => []),
        listTaskSessions({ projectRoot: layout.projectRoot }).catch(() => []),
        readProductivityEvents({ projectRoot: layout.projectRoot }).catch(() => []),
        listContextSuggestions({ projectRoot: layout.projectRoot }).catch(() => [])
      ]);

      const summary = computeMetricsSummary({
        context_units: payload.context_units,
        goals: payload.goals,
        decisions: payload.decisions,
        invariants: payload.invariants,
        components: payload.components,
        iterations: payload.iterations,
        retrieval_feedback_events: feedbackEvents,
        task_sessions: taskSessions,
        productivity_events: productivityEvents,
        include_deprecated_context: false
      });

      const productMetricsSnapshot = buildProductMetricsSnapshot({
        projectRoot: layout.projectRoot,
        today: summary.today,
        storePaths: {
          contextRoot: layout.contextRoot,
          iterationsRoot: layout.iterationsRoot,
          registriesRoot: layout.registriesRoot,
          hasProjectManifest: Boolean(layout.manifest),
          fingerprintKey: cacheKey ?? 'unknown'
        },
        contextUnits: payload.context_units,
        feedbackEvents,
        taskSessions,
        productivityEvents,
        suggestions,
        includeDeprecatedContext: false
      });

      const client = createCloudClient({ baseUrl: resolved.cloudUrl, apiKey: resolved.apiKey });
      await client.uploadMetrics(resolved.projectId, productMetricsSnapshot);
      process.stdout.write(
        `Uploaded product metrics snapshot id=${productMetricsSnapshot.snapshot_id} captured_at=${productMetricsSnapshot.captured_at}\n`
      );
    });

  return cmd;
}
