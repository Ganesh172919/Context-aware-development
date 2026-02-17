/**
 * `cad bundle|share` — Portable export/import/diff for multi-agent handoff.
 */
import { Command } from 'commander';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import {
  buildBundleConflictEntry,
  buildBundleConflictReport,
  normalizeBundleValue,
  type BundleConflictEntry,
  type BundleConflictReport,
  type BundleConflictStrategy,
  type BundleStoreName
} from '../bundle/bundleDiff.js';
import {
  CadBundleSchema,
  stableStringify,
  type CadBundle,
  type CadBundleRuntime
} from '../bundle/bundleSchema.js';
import { ComponentStore } from '../component-registry/componentStore.js';
import { listContextSuggestions } from '../context-engine/contextSuggestion.js';
import {
  ContextSuggestionSchema,
  type ContextSuggestion
} from '../context-engine/contextSuggestionSchema.js';
import { ContextStore } from '../context-engine/contextStore.js';
import { renderContextIndexMarkdown } from '../context-engine/indexRenderer.js';
import type { ParsedContextUnit } from '../context-engine/io.js';
import { DecisionHistoryStore } from '../decision-recorder/decisionHistoryStore.js';
import { GoalStore } from '../goal-tracker/goalStore.js';
import { InvariantStore } from '../invariant-guardian/invariantStore.js';
import { IterationStore } from '../iteration-memory/iterationStore.js';
import {
  RetrievalFeedbackEventSchema,
  readRetrievalFeedbackEvents,
  type RetrievalFeedbackEvent
} from '../runtime/feedbackStore.js';
import {
  ProductivityEventSchema,
  TaskSessionSchema,
  listTaskSessions,
  readProductivityEvents,
  type ProductivityEvent,
  type TaskSession
} from '../runtime/taskSession.js';
import { atomicWriteFile } from '../shared/atomicWrite.js';
import { withFileLock } from '../shared/fileLock.js';
import { resolveProjectLayout, resolvePathFromProjectRoot } from '../runtime/projectLayout.js';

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

async function readBundleFromPath(bundlePath: string, baseDir: string): Promise<CadBundle> {
  const raw = await fs.readFile(bundlePath, 'utf8');
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (err) {
    throw new Error(
      `Invalid JSON in ${path.relative(baseDir, bundlePath)}: ${err instanceof Error ? err.message : String(err)}`
    );
  }
  const parsed = CadBundleSchema.safeParse(json);
  if (!parsed.success) {
    throw new Error(String(parsed.error));
  }
  return parsed.data;
}

function compareStoreEntries<
  TLocal extends { id: string },
  TIncoming extends { id: string }
>(options: {
  store: BundleStoreName;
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

async function writeConflictReportIfRequested(options: {
  report: BundleConflictReport;
  outPath?: string;
}): Promise<void> {
  if (!options.outPath) return;
  await fs.mkdir(path.dirname(options.outPath), { recursive: true });
  await atomicWriteFile(options.outPath, `${JSON.stringify(options.report, null, 2)}\n`, {
    encoding: 'utf8'
  });
}

function renderImportCounts(label: string, counts: ImportCounts): string {
  return `${label}: +${counts.added} ~${counts.updated} =${counts.skipped} !${counts.conflicts}`;
}

type RuntimeStoreName = 'feedback_events' | 'productivity_events' | 'task_sessions' | 'suggestions';

type RuntimeMergeConflict = {
  store: RuntimeStoreName;
  id: string;
  diff_paths: string[];
};

type RuntimeMergeStoreResult<T extends { id: string }> = {
  merged: T[];
  counts: ImportCounts;
  conflicts: RuntimeMergeConflict[];
};

type RuntimeMergeSummary = {
  merge_requested: boolean;
  merge_available: boolean;
  counts_by_store: Record<RuntimeStoreName, ImportCounts>;
  conflict_count: number;
  conflicts: RuntimeMergeConflict[];
};

function runtimeFeedbackFile(projectRoot: string): string {
  return path.resolve(projectRoot, '.cad/feedback/events.jsonl');
}

function runtimeAnalyticsFile(projectRoot: string): string {
  return path.resolve(projectRoot, '.cad/analytics/events.jsonl');
}

function runtimeSessionsDir(projectRoot: string): string {
  return path.resolve(projectRoot, '.cad/task-sessions');
}

function runtimeSuggestionsDir(projectRoot: string): string {
  return path.resolve(projectRoot, '.cad/suggestions');
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function collectDiffPaths(
  localValue: unknown,
  incomingValue: unknown,
  currentPath: string,
  out: string[],
  maxPaths: number
): void {
  if (out.length >= maxPaths) return;
  if (Object.is(localValue, incomingValue)) return;

  if (Array.isArray(localValue) && Array.isArray(incomingValue)) {
    const localArray = localValue as unknown[];
    const incomingArray = incomingValue as unknown[];
    const max = Math.max(localValue.length, incomingValue.length);
    for (let i = 0; i < max; i += 1) {
      if (out.length >= maxPaths) return;
      const left = localArray[i];
      const right = incomingArray[i];
      if (i >= localArray.length || i >= incomingArray.length) {
        out.push(`${currentPath}[${i}]`);
        continue;
      }
      collectDiffPaths(left, right, `${currentPath}[${i}]`, out, maxPaths);
    }
    return;
  }

  if (isPlainObject(localValue) && isPlainObject(incomingValue)) {
    const keys = new Set([...Object.keys(localValue), ...Object.keys(incomingValue)]);
    for (const key of [...keys].sort((a, b) => a.localeCompare(b))) {
      if (out.length >= maxPaths) return;
      const hasLocal = Object.prototype.hasOwnProperty.call(localValue, key);
      const hasIncoming = Object.prototype.hasOwnProperty.call(incomingValue, key);
      if (!hasLocal || !hasIncoming) {
        out.push(`${currentPath}.${key}`);
        continue;
      }
      collectDiffPaths(localValue[key], incomingValue[key], `${currentPath}.${key}`, out, maxPaths);
    }
    return;
  }

  out.push(currentPath);
}

function summarizeDiffPaths(local: unknown, incoming: unknown, maxPaths = 8): string[] {
  const localNormalized = normalizeBundleValue(local);
  const incomingNormalized = normalizeBundleValue(incoming);
  const paths: string[] = [];
  collectDiffPaths(localNormalized, incomingNormalized, '$', paths, maxPaths);
  return paths;
}

function sortByRecordedAt<T extends { id: string; recorded_at: string }>(items: T[]): T[] {
  return items
    .slice()
    .sort(
      (left, right) =>
        left.recorded_at.localeCompare(right.recorded_at) || left.id.localeCompare(right.id)
    );
}

function sortByCreatedAt<T extends { id: string; created_at: string }>(items: T[]): T[] {
  return items
    .slice()
    .sort(
      (left, right) =>
        left.created_at.localeCompare(right.created_at) || left.id.localeCompare(right.id)
    );
}

function mergeRuntimeRecords<T extends { id: string }>(options: {
  store: RuntimeStoreName;
  local: T[];
  incoming: T[];
  conflictStrategy: BundleConflictStrategy;
  sort: (items: T[]) => T[];
}): RuntimeMergeStoreResult<T> {
  const localById = new Map(options.local.map((entry) => [entry.id, entry]));
  const mergedById = new Map(options.local.map((entry) => [entry.id, entry]));
  const counts: ImportCounts = { added: 0, updated: 0, skipped: 0, conflicts: 0 };
  const conflicts: RuntimeMergeConflict[] = [];

  for (const incoming of options.incoming.slice().sort((a, b) => a.id.localeCompare(b.id))) {
    const local = localById.get(incoming.id);
    if (!local) {
      mergedById.set(incoming.id, incoming);
      counts.added += 1;
      continue;
    }

    const localNormalized = normalizeBundleValue(local);
    const incomingNormalized = normalizeBundleValue(incoming);
    if (stableStringify(localNormalized) === stableStringify(incomingNormalized)) {
      counts.skipped += 1;
      continue;
    }

    counts.conflicts += 1;
    conflicts.push({
      store: options.store,
      id: incoming.id,
      diff_paths: summarizeDiffPaths(localNormalized, incomingNormalized)
    });

    if (options.conflictStrategy === 'keep-incoming') {
      mergedById.set(incoming.id, incoming);
      counts.updated += 1;
    } else {
      counts.skipped += 1;
    }
  }

  return {
    merged: options.sort([...mergedById.values()]),
    counts,
    conflicts
  };
}

async function writeFeedbackEvents(
  projectRoot: string,
  events: RetrievalFeedbackEvent[]
): Promise<void> {
  const filePath = runtimeFeedbackFile(projectRoot);
  await withFileLock(
    filePath,
    async () => {
      const normalized = sortByRecordedAt(
        events.map((event) => RetrievalFeedbackEventSchema.parse(event))
      );
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      await atomicWriteFile(
        filePath,
        normalized.length > 0
          ? `${normalized.map((event) => JSON.stringify(event)).join('\n')}\n`
          : '',
        { encoding: 'utf8' }
      );
    },
    { lockPath: `${filePath}.lock` }
  );
}

async function writeProductivityEvents(
  projectRoot: string,
  events: ProductivityEvent[]
): Promise<void> {
  const filePath = runtimeAnalyticsFile(projectRoot);
  await withFileLock(
    filePath,
    async () => {
      const normalized = sortByRecordedAt(
        events.map((event) => ProductivityEventSchema.parse(event))
      );
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      await atomicWriteFile(
        filePath,
        normalized.length > 0
          ? `${normalized.map((event) => JSON.stringify(event)).join('\n')}\n`
          : '',
        { encoding: 'utf8' }
      );
    },
    { lockPath: `${filePath}.lock` }
  );
}

async function writeTaskSessions(projectRoot: string, sessions: TaskSession[]): Promise<void> {
  const sessionsDir = runtimeSessionsDir(projectRoot);
  await fs.mkdir(sessionsDir, { recursive: true });
  await withFileLock(
    sessionsDir,
    async () => {
      const normalized = sortByCreatedAt(
        sessions.map((session) => TaskSessionSchema.parse(session))
      );
      for (const session of normalized) {
        const filePath = path.join(sessionsDir, `${session.id}.json`);
        await atomicWriteFile(filePath, `${JSON.stringify(session, null, 2)}\n`, {
          encoding: 'utf8'
        });
      }
    },
    { lockPath: path.join(sessionsDir, '.sessions.lock') }
  );
}

async function writeSuggestions(
  projectRoot: string,
  suggestions: ContextSuggestion[]
): Promise<void> {
  const suggestionsDir = runtimeSuggestionsDir(projectRoot);
  await fs.mkdir(suggestionsDir, { recursive: true });
  await withFileLock(
    suggestionsDir,
    async () => {
      const normalized = sortByCreatedAt(
        suggestions.map((suggestion) => ContextSuggestionSchema.parse(suggestion))
      );
      for (const suggestion of normalized) {
        const filePath = path.join(suggestionsDir, `${suggestion.id}.json`);
        await atomicWriteFile(filePath, `${JSON.stringify(suggestion, null, 2)}\n`, {
          encoding: 'utf8'
        });
      }
    },
    { lockPath: path.join(suggestionsDir, '.suggestions.lock') }
  );
}

async function mergeRuntimeBundle(options: {
  projectRoot: string;
  runtime: CadBundleRuntime | undefined;
  conflictStrategy: BundleConflictStrategy;
  dryRun: boolean;
}): Promise<RuntimeMergeSummary> {
  if (!options.runtime) {
    return {
      merge_requested: true,
      merge_available: false,
      counts_by_store: {
        feedback_events: { added: 0, updated: 0, skipped: 0, conflicts: 0 },
        productivity_events: { added: 0, updated: 0, skipped: 0, conflicts: 0 },
        task_sessions: { added: 0, updated: 0, skipped: 0, conflicts: 0 },
        suggestions: { added: 0, updated: 0, skipped: 0, conflicts: 0 }
      },
      conflict_count: 0,
      conflicts: []
    };
  }

  const [localFeedback, localProductivity, localSessions, localSuggestions] = await Promise.all([
    readRetrievalFeedbackEvents({ projectRoot: options.projectRoot }).catch(() => []),
    readProductivityEvents({ projectRoot: options.projectRoot }).catch(() => []),
    listTaskSessions({ projectRoot: options.projectRoot }).catch(() => []),
    listContextSuggestions({ projectRoot: options.projectRoot }).catch(() => [])
  ]);

  const feedbackMerge = mergeRuntimeRecords({
    store: 'feedback_events',
    local: localFeedback,
    incoming: options.runtime.feedback_events ?? [],
    conflictStrategy: options.conflictStrategy,
    sort: sortByRecordedAt
  });
  const productivityMerge = mergeRuntimeRecords({
    store: 'productivity_events',
    local: localProductivity,
    incoming: options.runtime.productivity_events ?? [],
    conflictStrategy: options.conflictStrategy,
    sort: sortByRecordedAt
  });
  const sessionsMerge = mergeRuntimeRecords({
    store: 'task_sessions',
    local: localSessions,
    incoming: options.runtime.task_sessions ?? [],
    conflictStrategy: options.conflictStrategy,
    sort: sortByCreatedAt
  });
  const suggestionsMerge = mergeRuntimeRecords({
    store: 'suggestions',
    local: localSuggestions,
    incoming: options.runtime.suggestions ?? [],
    conflictStrategy: options.conflictStrategy,
    sort: sortByCreatedAt
  });

  const conflicts = [
    ...feedbackMerge.conflicts,
    ...productivityMerge.conflicts,
    ...sessionsMerge.conflicts,
    ...suggestionsMerge.conflicts
  ].sort((left, right) => left.store.localeCompare(right.store) || left.id.localeCompare(right.id));

  if (!options.dryRun && !(options.conflictStrategy === 'fail' && conflicts.length > 0)) {
    await writeFeedbackEvents(options.projectRoot, feedbackMerge.merged);
    await writeProductivityEvents(options.projectRoot, productivityMerge.merged);
    await writeTaskSessions(options.projectRoot, sessionsMerge.merged);
    if (options.runtime.suggestions) {
      await writeSuggestions(options.projectRoot, suggestionsMerge.merged);
    }
  }

  return {
    merge_requested: true,
    merge_available: true,
    counts_by_store: {
      feedback_events: feedbackMerge.counts,
      productivity_events: productivityMerge.counts,
      task_sessions: sessionsMerge.counts,
      suggestions: suggestionsMerge.counts
    },
    conflict_count: conflicts.length,
    conflicts
  };
}

export function createBundleCommands(): Command {
  const cmd = new Command('bundle')
    .alias('share')
    .description('Multi-agent sharing: export/import/diff CAD bundles (JSON)');

  cmd
    .command('export')
    .description('Export local registries to a portable JSON bundle')
    .option('--out <file>', 'Output file path', 'cad-bundle.json')
    .option(
      '--include-runtime',
      'Include runtime logs/sessions in bundle runtime section (schema v2)'
    )
    .option(
      '--include-suggestions',
      'Include suggestions in runtime section (requires --include-runtime)'
    )
    .action(
      async (options: { out: string; includeRuntime?: boolean; includeSuggestions?: boolean }) => {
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

        const [contextUnits, goals, invariants, decisions, components, iterations] =
          await Promise.all([
            ctxStore.list(),
            goalStore.list(),
            invariantStore.list(),
            decisionStore.list(),
            componentStore.list(),
            iterationStore.list()
          ]);

        let runtime: CadBundleRuntime | undefined;
        if (options.includeRuntime) {
          const [feedbackEvents, productivityEvents, taskSessions, suggestions] = await Promise.all(
            [
              readRetrievalFeedbackEvents({ projectRoot: layout.projectRoot }).catch(() => []),
              readProductivityEvents({ projectRoot: layout.projectRoot }).catch(() => []),
              listTaskSessions({ projectRoot: layout.projectRoot }).catch(() => []),
              options.includeSuggestions
                ? listContextSuggestions({ projectRoot: layout.projectRoot }).catch(() => [])
                : Promise.resolve(undefined)
            ]
          );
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

        const outPath = resolvePathFromProjectRoot(layout.projectRoot, options.out);
        await atomicWriteFile(outPath, `${JSON.stringify(bundle, null, 2)}\n`, {
          encoding: 'utf8'
        });
        process.stdout.write(`Wrote ${path.relative(layout.projectRoot, outPath)}\n`);
      }
    );

  cmd
    .command('diff')
    .description('Diff a bundle against local stores and output structured conflicts')
    .requiredOption('--from <file>', 'Input bundle path')
    .option('--out <file>', 'Write structured conflict report to file')
    .option('--json', 'Print structured conflict report as JSON')
    .action(async (options: { from: string; out?: string; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const fromPath = resolvePathFromProjectRoot(layout.projectRoot, options.from);
      const bundle = await readBundleFromPath(fromPath, layout.projectRoot);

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
        sourceBundle: path.relative(layout.projectRoot, fromPath).replaceAll('\\', '/'),
        conflicts: [
          ...contextComparison.conflicts,
          ...goalComparison.conflicts,
          ...invariantComparison.conflicts,
          ...decisionComparison.conflicts,
          ...componentComparison.conflicts,
          ...iterationComparison.conflicts
        ]
      });
      const conflictOutPath = options.out
        ? resolvePathFromProjectRoot(layout.projectRoot, options.out)
        : undefined;
      await writeConflictReportIfRequested({
        report,
        ...(conflictOutPath ? { outPath: conflictOutPath } : {})
      });

      if (options.json) {
        process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
      } else {
        process.stdout.write(
          `Conflicts: ${report.conflict_count} (context_units=${report.counts_by_store.context_units}, goals=${report.counts_by_store.goals}, invariants=${report.counts_by_store.invariants}, decisions=${report.counts_by_store.decisions}, components=${report.counts_by_store.components}, iterations=${report.counts_by_store.iterations})\n`
        );
        for (const conflict of report.conflicts) {
          const paths = conflict.diff.map((entry) => entry.path);
          const top = paths.slice(0, 5);
          const suffix = paths.length > top.length ? ' …' : '';
          process.stdout.write(
            `- ${conflict.store}: ${conflict.id} changes=${conflict.diff.length} paths=${top.join(', ')}${suffix}\n`
          );
        }
        if (conflictOutPath) {
          process.stdout.write(`Wrote ${path.relative(layout.projectRoot, conflictOutPath)}\n`);
        }
      }
    });

  cmd
    .command('import')
    .description('Import a JSON bundle with deterministic conflict handling')
    .requiredOption('--from <file>', 'Input bundle path')
    .option('--dry-run', 'Print what would change without writing')
    .option('--conflicts-out <file>', 'Write structured conflict report to file')
    .option(
      '--conflict-strategy <strategy>',
      'Conflict strategy: fail|keep-local|keep-incoming',
      'fail'
    )
    .option(
      '--on-conflict <policy>',
      'Alias for --conflict-strategy: error|keep-local|keep-incoming'
    )
    .option(
      '--merge-runtime',
      'Merge bundle.runtime logs/sessions into local .cad runtime stores using deterministic merge semantics'
    )
    .option('--no-index', 'Do not regenerate Context/index.md or Iterations/index.md')
    .action(
      async (options: {
        from: string;
        dryRun?: boolean;
        conflictsOut?: string;
        conflictStrategy?: string;
        onConflict?: string;
        mergeRuntime?: boolean;
        index?: boolean;
      }) => {
        const layout = await resolveProjectLayout();
        const fromPath = resolvePathFromProjectRoot(layout.projectRoot, options.from);
        const bundle = await readBundleFromPath(fromPath, layout.projectRoot);
        const conflictStrategy = parseConflictStrategy(
          options.onConflict ?? options.conflictStrategy
        );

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
          sourceBundle: path.relative(layout.projectRoot, fromPath).replaceAll('\\', '/'),
          conflicts: [
            ...contextComparison.conflicts,
            ...goalComparison.conflicts,
            ...invariantComparison.conflicts,
            ...decisionComparison.conflicts,
            ...componentComparison.conflicts,
            ...iterationComparison.conflicts
          ]
        });
        const conflictsOutPath = options.conflictsOut
          ? resolvePathFromProjectRoot(layout.projectRoot, options.conflictsOut)
          : undefined;
        await writeConflictReportIfRequested({
          report,
          ...(conflictsOutPath ? { outPath: conflictsOutPath } : {})
        });

        const countsByStore = {
          context_units: { ...contextComparison.counts },
          goals: { ...goalComparison.counts },
          invariants: { ...invariantComparison.counts },
          decisions: { ...decisionComparison.counts },
          components: { ...componentComparison.counts },
          iterations: { ...iterationComparison.counts }
        };
        if (conflictStrategy === 'keep-incoming') {
          countsByStore.context_units.updated = contextComparison.incomingConflicts.length;
          countsByStore.goals.updated = goalComparison.incomingConflicts.length;
          countsByStore.invariants.updated = invariantComparison.incomingConflicts.length;
          countsByStore.decisions.updated = decisionComparison.incomingConflicts.length;
          countsByStore.components.updated = componentComparison.incomingConflicts.length;
          countsByStore.iterations.updated = iterationComparison.incomingConflicts.length;
        } else if (conflictStrategy === 'keep-local') {
          countsByStore.context_units.skipped += contextComparison.incomingConflicts.length;
          countsByStore.goals.skipped += goalComparison.incomingConflicts.length;
          countsByStore.invariants.skipped += invariantComparison.incomingConflicts.length;
          countsByStore.decisions.skipped += decisionComparison.incomingConflicts.length;
          countsByStore.components.skipped += componentComparison.incomingConflicts.length;
          countsByStore.iterations.skipped += iterationComparison.incomingConflicts.length;
        }

        process.stdout.write(
          `${renderImportCounts('Context units', countsByStore.context_units)}\n` +
            `${renderImportCounts('Goals', countsByStore.goals)}\n` +
            `${renderImportCounts('Invariants', countsByStore.invariants)}\n` +
            `${renderImportCounts('Decisions', countsByStore.decisions)}\n` +
            `${renderImportCounts('Components', countsByStore.components)}\n` +
            `${renderImportCounts('Iterations', countsByStore.iterations)}\n`
        );

        const runtimeMergePreview = options.mergeRuntime
          ? await mergeRuntimeBundle({
              projectRoot: layout.projectRoot,
              runtime: bundle.runtime,
              conflictStrategy,
              dryRun: true
            })
          : undefined;
        if (runtimeMergePreview) {
          if (!runtimeMergePreview.merge_available) {
            process.stdout.write('Runtime merge: no runtime section found in bundle.\n');
          } else {
            process.stdout.write(
              `${renderImportCounts('Runtime feedback_events', runtimeMergePreview.counts_by_store.feedback_events)}\n` +
                `${renderImportCounts('Runtime productivity_events', runtimeMergePreview.counts_by_store.productivity_events)}\n` +
                `${renderImportCounts('Runtime task_sessions', runtimeMergePreview.counts_by_store.task_sessions)}\n` +
                `${renderImportCounts('Runtime suggestions', runtimeMergePreview.counts_by_store.suggestions)}\n`
            );
          }
        }

        if (report.conflict_count > 0 && conflictStrategy === 'fail') {
          process.stderr.write(`Conflicts detected (${report.conflict_count}):\n`);
          for (const conflict of report.conflicts) {
            process.stderr.write(`- ${conflict.store}: ${conflict.id}\n`);
          }
          process.exitCode = 1;
          return;
        }
        if (
          runtimeMergePreview &&
          runtimeMergePreview.conflict_count > 0 &&
          conflictStrategy === 'fail'
        ) {
          process.stderr.write(
            `Runtime conflicts detected (${runtimeMergePreview.conflict_count}):\n`
          );
          for (const conflict of runtimeMergePreview.conflicts.slice(0, 20)) {
            process.stderr.write(
              `- ${conflict.store}: ${conflict.id} paths=${conflict.diff_paths.join(', ')}\n`
            );
          }
          if (runtimeMergePreview.conflicts.length > 20) {
            process.stderr.write(
              `- ... ${runtimeMergePreview.conflicts.length - 20} more runtime conflicts\n`
            );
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
            conflictStrategy === 'keep-incoming'
              ? contextComparison.incomingConflicts.length +
                goalComparison.incomingConflicts.length +
                invariantComparison.incomingConflicts.length +
                decisionComparison.incomingConflicts.length +
                componentComparison.incomingConflicts.length +
                iterationComparison.incomingConflicts.length
              : 0;
          const runtimeWouldAdd = runtimeMergePreview
            ? runtimeMergePreview.counts_by_store.feedback_events.added +
              runtimeMergePreview.counts_by_store.productivity_events.added +
              runtimeMergePreview.counts_by_store.task_sessions.added +
              runtimeMergePreview.counts_by_store.suggestions.added
            : 0;
          const runtimeWouldUpdate = runtimeMergePreview
            ? runtimeMergePreview.counts_by_store.feedback_events.updated +
              runtimeMergePreview.counts_by_store.productivity_events.updated +
              runtimeMergePreview.counts_by_store.task_sessions.updated +
              runtimeMergePreview.counts_by_store.suggestions.updated
            : 0;
          process.stdout.write(
            `Dry run: ${wouldAdd + runtimeWouldAdd} would be added, ${wouldUpdate + runtimeWouldUpdate} would be updated.\n`
          );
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

        if (conflictStrategy === 'keep-incoming') {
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
            (conflictStrategy === 'keep-incoming' &&
              contextComparison.incomingConflicts.length > 0);
          const iterationMutated =
            iterationComparison.additions.length > 0 ||
            (conflictStrategy === 'keep-incoming' &&
              iterationComparison.incomingConflicts.length > 0);
          if (contextMutated) {
            await writeContextIndex(layout.contextRoot);
          }
          if (iterationMutated) {
            await iterationStore.writeIndex();
          }
        }

        if (options.mergeRuntime) {
          const runtimeApplied = await mergeRuntimeBundle({
            projectRoot: layout.projectRoot,
            runtime: bundle.runtime,
            conflictStrategy,
            dryRun: false
          });
          if (runtimeApplied.merge_available) {
            process.stdout.write('Runtime merge applied.\n');
          }
        }
      }
    );

  return cmd;
}
