/**
 * `cad perf` commands (local benchmarking).
 *
 * This module provides deterministic, local micro-benchmarks for common
 * ContextOS hot paths, including:
 * - store snapshot load/refresh,
 * - context package building (multiple retrieval strategies),
 * - deterministic semantic-ish search (feature hashing),
 * - metrics summary computation.
 *
 * Why it exists:
 * - Catch performance regressions in `npm run local:verify` without relying on
 *   hosted infrastructure or non-deterministic benchmarks.
 *
 * Practical tips:
 * - Use warmup iterations to reduce cold-start noise.
 * - Prefer `--assert-p95` as a coarse regression gate (numbers vary by machine).
 *
 * See also:
 * - `scripts/ops/baseline-dashboard.mjs` and `docs/BENCHMARKING.md` for how perf
 *   artifacts are used in release readiness workflows.
 */
import { Command } from 'commander';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import {
  buildContextPackage,
  buildContextPackagePlan,
  materializeContextPackageFromPlan,
  precomputeRetrievalCorpusCaches
} from '../context-engine/retrieval.js';
import { fitAcceptanceModel } from '../cognition/acceptanceModel.js';
import { buildCognitionGraph, computeGraphMetrics } from '../cognition/graph.js';
import { planTask } from '../planning/htnPlanner.js';
import {
  precomputeSemanticEmbeddings,
  semanticSearchContextIndexUnits,
  semanticSearchContextUnits
} from '../context-engine/semanticSearch.js';
import type { ContextUnit } from '../context-engine/contextUnitSchema.js';
import type { ParsedContextUnit } from '../context-engine/io.js';
import type { ContextCompiledIndexUnit } from '../context-engine/indexRenderer.js';
import { computeMetricsSummary } from '../analytics/metrics.js';
import { materializeContextUnitsById } from '../context-engine/contextMaterializer.js';
import { loadContextIndexCache, warmContextIndexCache } from '../runtime/contextIndexCache.js';
import {
  loadRetrievalCorpusCache,
  loadSemsearchEmbeddingCache,
  warmRetrievalCorpusCache,
  warmSemsearchEmbeddingCache
} from '../runtime/contextCache.js';
import {
  computeStoreFingerprintState,
  loadStoreSnapshot,
  type ResolvedFingerprintStrategy
} from '../runtime/storeCache.js';
import { resolveProjectLayout, resolvePathFromProjectRoot } from '../runtime/projectLayout.js';
import { collectInvariantCheckResults } from './invariantCommands.js';
import { parseContextLoadMode, type ContextLoadMode } from './loadMode.js';
import { resolveCachePolicy, type CachePolicy } from '../runtime/cachePolicy.js';
import { GoalStore } from '../goal-tracker/goalStore.js';
import { ComponentStore } from '../component-registry/componentStore.js';
import { DecisionHistoryStore } from '../decision-recorder/decisionHistoryStore.js';
import { InvariantStore } from '../invariant-guardian/invariantStore.js';
import { IterationStore } from '../iteration-memory/iterationStore.js';

type PerfStats = {
  min_ms: number;
  max_ms: number;
  avg_ms: number;
  p50_ms: number;
  p95_ms: number;
};

type MemoryStats = {
  min_mb: number;
  max_mb: number;
  avg_mb: number;
  p50_mb: number;
  p95_mb: number;
};

type BenchOperationReport = {
  name: string;
  iterations: number;
  warmup: number;
  skipped?: boolean;
  skip_reason?: string;
  stats: PerfStats;
  samples_ms: number[];
  rss_mb: MemoryStats;
  samples_rss_mb: number[];
};

type BenchReport = {
  generated_at: string;
  iterations: number;
  warmup: number;
  cache_hit: boolean;
  load_mode: Exclude<ContextLoadMode, 'auto'>;
  fingerprint_strategy: ResolvedFingerprintStrategy;
  cache_policy: CachePolicy;
  cache: {
    key: string | null;
    store_snapshot_cache_hit: boolean | null;
    context_index_cache_hit: boolean | null;
    retrieval_corpus_cache_hit: boolean | null;
    semsearch_embedding_cache_hit: boolean | null;
    derived_cache_eligible_reads: number;
    derived_cache_fallback_recomputes: number;
    derived_recompute_rate: number;
    derived_cache_write_attempts: number;
    derived_cache_write_successes: number;
    derived_cache_write_failures: number;
  };
  operations: BenchOperationReport[];
};

function parsePositiveInt(raw: string, flag: string): number {
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`Invalid ${flag} ${raw}; expected a positive integer`);
  }
  return value;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const rank = Math.max(0, Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1));
  const value = sorted[rank];
  return value ?? 0;
}

function summarize(samples: number[]): PerfStats {
  const sorted = samples.slice().sort((a, b) => a - b);
  const sum = sorted.reduce((acc, value) => acc + value, 0);
  return {
    min_ms: sorted[0] ?? 0,
    max_ms: sorted[sorted.length - 1] ?? 0,
    avg_ms: sorted.length > 0 ? sum / sorted.length : 0,
    p50_ms: percentile(sorted, 50),
    p95_ms: percentile(sorted, 95)
  };
}

function summarizeMemory(samples: number[]): MemoryStats {
  const sorted = samples.slice().sort((a, b) => a - b);
  const sum = sorted.reduce((acc, value) => acc + value, 0);
  return {
    min_mb: sorted[0] ?? 0,
    max_mb: sorted[sorted.length - 1] ?? 0,
    avg_mb: sorted.length > 0 ? sum / sorted.length : 0,
    p50_mb: percentile(sorted, 50),
    p95_mb: percentile(sorted, 95)
  };
}

function toParsedUnitFromCompiledIndex(entry: ContextCompiledIndexUnit): ParsedContextUnit {
  return {
    id: entry.id,
    type: entry.type,
    scope: {
      level: entry.scope.level as ParsedContextUnit['scope']['level'],
      components: [...entry.scope.components],
      applies_to: [...entry.scope.applies_to],
      temporal: entry.scope.temporal as ParsedContextUnit['scope']['temporal']
    },
    statement: entry.statement,
    rationale: entry.rationale,
    source: { origin: 'repository', references: [] },
    evidence: { kind: 'paraphrase', details: '' },
    validity: {
      state: entry.validity.state as ParsedContextUnit['validity']['state'],
      reviewed: entry.derived.reviewed,
      review_interval_days: entry.derived.review_interval_days
    },
    confidence: 'medium',
    tags: [...entry.tags],
    related: [...entry.related],
    last_reviewed: entry.derived.last_reviewed,
    __meta: {
      file: entry.meta.file,
      docIndex: entry.meta.docIndex
    }
  };
}

function toContextUnitFromCompiledIndex(entry: ContextCompiledIndexUnit): ContextUnit {
  return {
    id: entry.id,
    type: entry.type,
    scope: {
      level: entry.scope.level as ContextUnit['scope']['level'],
      components: [...entry.scope.components],
      applies_to: [...entry.scope.applies_to],
      temporal: entry.scope.temporal as ContextUnit['scope']['temporal']
    },
    statement: entry.statement,
    rationale: entry.rationale,
    source: { origin: 'repository', references: [] },
    evidence: { kind: 'paraphrase', details: '' },
    validity: {
      state: entry.validity.state as ContextUnit['validity']['state'],
      reviewed: entry.derived.reviewed,
      review_interval_days: entry.derived.review_interval_days
    },
    confidence: 'medium',
    tags: [...entry.tags],
    related: [...entry.related],
    last_reviewed: entry.derived.last_reviewed,
    __meta: {
      file: entry.meta.file,
      docIndex: entry.meta.docIndex
    }
  };
}

async function computeContextCacheKey(
  projectRoot: string,
  storeRoots?: { context?: string; iterations?: string; registries?: string }
): Promise<{
  key: string;
  strategy: ResolvedFingerprintStrategy;
}> {
  const state = await computeStoreFingerprintState(projectRoot, storeRoots);
  return {
    key: state.key,
    strategy: state.strategy
  };
}

function resolveIndexedUnitFile(projectRoot: string, filePath: string): string {
  if (path.isAbsolute(filePath)) return filePath;
  return path.resolve(projectRoot, filePath);
}

function skippedOperationReport(
  name: string,
  reason: string,
  iterations: number,
  warmup: number
): BenchOperationReport {
  const emptyPerf: PerfStats = {
    min_ms: 0,
    max_ms: 0,
    avg_ms: 0,
    p50_ms: 0,
    p95_ms: 0
  };
  const emptyMem: MemoryStats = {
    min_mb: 0,
    max_mb: 0,
    avg_mb: 0,
    p50_mb: 0,
    p95_mb: 0
  };
  return {
    name,
    iterations,
    warmup,
    skipped: true,
    skip_reason: reason,
    stats: emptyPerf,
    samples_ms: [],
    rss_mb: emptyMem,
    samples_rss_mb: []
  };
}

async function benchmarkOperation(
  name: string,
  fn: () => void | Promise<void>,
  iterations: number,
  warmup: number
): Promise<BenchOperationReport> {
  for (let i = 0; i < warmup; i++) {
    await fn();
  }

  const samples: number[] = [];
  const rssSamples: number[] = [];
  for (let i = 0; i < iterations; i++) {
    const start = process.hrtime.bigint();
    await fn();
    const end = process.hrtime.bigint();
    samples.push(Number(end - start) / 1_000_000);
    rssSamples.push(process.memoryUsage().rss / (1024 * 1024));
  }

  return {
    name,
    iterations,
    warmup,
    samples_ms: samples,
    stats: summarize(samples),
    rss_mb: summarizeMemory(rssSamples),
    samples_rss_mb: rssSamples
  };
}

export function createPerfCommands(): Command {
  const cmd = new Command('perf').description('Performance tools for local benchmarking');

  cmd
    .command('bench')
    .description('Benchmark core local read workflows (warm benchmark mode)')
    .option('--iterations <n>', 'Measured iterations per operation', '20')
    .option('--warmup <n>', 'Warmup iterations per operation', '5')
    .option(
      '--load-mode <mode>',
      'Context load mode for package/semsearch paths: full|index|auto',
      'auto'
    )
    .option(
      '--cache-policy <policy>',
      'Cache policy: read-write|read-only (default: CAD_CACHE_POLICY or read-write)'
    )
    .option('--assert-p95 <ms>', 'Fail if any operation p95 exceeds this threshold (ms)')
    .option(
      '--measure-incremental-refresh',
      'Measure incremental store snapshot refresh by mutating one context unit file'
    )
    .option(
      '--measure-git-dirty-transition',
      'Measure clean git-tree â†’ dirty incremental snapshot refresh by mutating one context unit file'
    )
    .option('--json', 'Output JSON')
    .option('--out <file>', 'Write JSON report to file')
    .action(
      async (options: {
        iterations: string;
        warmup: string;
        loadMode: string;
        cachePolicy?: string;
        assertP95?: string;
        measureIncrementalRefresh?: boolean;
        measureGitDirtyTransition?: boolean;
        json?: boolean;
        out?: string;
      }) => {
        const iterations = parsePositiveInt(options.iterations, '--iterations');
        const warmup = parsePositiveInt(options.warmup, '--warmup');
        const cachePolicy = resolveCachePolicy(options.cachePolicy);
        const assertP95 =
          options.assertP95 !== undefined ? Number.parseFloat(options.assertP95) : undefined;
        if (assertP95 !== undefined && (!Number.isFinite(assertP95) || assertP95 <= 0)) {
          throw new Error(`Invalid --assert-p95 ${options.assertP95}; expected a positive number`);
        }

        const layout = await resolveProjectLayout();
        const projectRoot = layout.projectRoot;
        const requestedLoadMode = parseContextLoadMode(options.loadMode);
        const snapshotOptions = {
          projectRoot,
          cachePolicy,
          ...(layout.manifest ? { storeRoots: layout.manifest.stores } : {})
        };
        const includeDeprecated = false;

        let effectiveLoadMode: Exclude<ContextLoadMode, 'auto'> =
          requestedLoadMode === 'index' ? 'index' : 'full';
        let cacheKey: string | null = null;
        let fingerprintStrategy: ResolvedFingerprintStrategy = 'stat';
        let initialStoreSnapshotCacheHit = false;
        let storeSnapshotCacheHit: boolean | null = null;
        let contextIndexCacheHit: boolean | null = null;
        let retrievalCorpusCacheHit: boolean | null = null;
        let semsearchEmbeddingCacheHit: boolean | null = null;
        let derivedCacheEligibleReads = 0;
        let derivedCacheFallbackRecomputes = 0;
        let derivedCacheWriteAttempts = 0;
        let derivedCacheWriteSuccesses = 0;
        let derivedCacheWriteFailures = 0;

        let loadedIndex:
          | {
              cacheHit: true;
              cachePath: string;
              units: ContextCompiledIndexUnit[];
              generated_at: string;
              units_count: number;
            }
          | {
              cacheHit: false;
              cachePath: string;
            }
          | undefined;
        let loadedRetrieval:
          | {
              cacheHit: true;
              cachePath: string;
              caches: ReturnType<typeof precomputeRetrievalCorpusCaches>;
              generated_at: string;
              units_count: number;
            }
          | {
              cacheHit: false;
              cachePath: string;
            }
          | undefined;
        let loadedSemsearch:
          | {
              cacheHit: true;
              cachePath: string;
              cache: ReturnType<typeof precomputeSemanticEmbeddings>;
              generated_at: string;
              units_count: number;
            }
          | {
              cacheHit: false;
              cachePath: string;
            }
          | undefined;
        let preloadedSnapshotResult: Awaited<ReturnType<typeof loadStoreSnapshot>> | undefined;

        if (requestedLoadMode !== 'full') {
          const fingerprinted = await computeContextCacheKey(
            projectRoot,
            layout.manifest ? { ...layout.manifest.stores } : undefined
          );
          cacheKey = fingerprinted.key;
          fingerprintStrategy = fingerprinted.strategy;
          derivedCacheEligibleReads += 3;
          [loadedIndex, loadedRetrieval, loadedSemsearch] = await Promise.all([
            loadContextIndexCache({
              key: cacheKey,
              includeDeprecated,
              projectRoot
            }),
            loadRetrievalCorpusCache({
              key: cacheKey,
              includeDeprecated,
              projectRoot
            }),
            loadSemsearchEmbeddingCache({
              key: cacheKey,
              dims: 512,
              includeDeprecated,
              projectRoot
            })
          ]);

          if (
            cachePolicy === 'read-write' &&
            (!loadedIndex.cacheHit || !loadedRetrieval.cacheHit || !loadedSemsearch.cacheHit)
          ) {
            preloadedSnapshotResult = await loadStoreSnapshot(snapshotOptions);
            initialStoreSnapshotCacheHit = preloadedSnapshotResult.cacheHit;
            storeSnapshotCacheHit = preloadedSnapshotResult.cacheHit;
            const warmUnits = preloadedSnapshotResult.snapshot.payload.context_units;
            const warmFingerprints = preloadedSnapshotResult.snapshot.fingerprints;

            if (!loadedIndex.cacheHit) {
              derivedCacheWriteAttempts += 1;
              try {
                await warmContextIndexCache({
                  units: warmUnits,
                  fingerprints: warmFingerprints,
                  includeDeprecated,
                  projectRoot,
                  contextRoot: layout.contextRoot,
                  cachePolicy
                });
                derivedCacheWriteSuccesses += 1;
              } catch {
                derivedCacheWriteFailures += 1;
              }
            }

            if (!loadedRetrieval.cacheHit) {
              derivedCacheWriteAttempts += 1;
              try {
                await warmRetrievalCorpusCache({
                  units: warmUnits,
                  fingerprints: warmFingerprints,
                  includeDeprecated,
                  projectRoot,
                  cachePolicy
                });
                derivedCacheWriteSuccesses += 1;
              } catch {
                derivedCacheWriteFailures += 1;
              }
            }

            if (!loadedSemsearch.cacheHit) {
              derivedCacheWriteAttempts += 1;
              try {
                await warmSemsearchEmbeddingCache({
                  units: warmUnits,
                  fingerprints: warmFingerprints,
                  dims: 512,
                  includeDeprecated,
                  projectRoot,
                  cachePolicy
                });
                derivedCacheWriteSuccesses += 1;
              } catch {
                derivedCacheWriteFailures += 1;
              }
            }

            [loadedIndex, loadedRetrieval, loadedSemsearch] = await Promise.all([
              loadContextIndexCache({
                key: cacheKey,
                includeDeprecated,
                projectRoot
              }),
              loadRetrievalCorpusCache({
                key: cacheKey,
                includeDeprecated,
                projectRoot
              }),
              loadSemsearchEmbeddingCache({
                key: cacheKey,
                dims: 512,
                includeDeprecated,
                projectRoot
              })
            ]);
          }

          contextIndexCacheHit = loadedIndex.cacheHit;
          retrievalCorpusCacheHit = loadedRetrieval.cacheHit;
          semsearchEmbeddingCacheHit = loadedSemsearch.cacheHit;

          if (requestedLoadMode === 'index') {
            if (!loadedIndex.cacheHit) {
              throw new Error(
                `Context index cache miss for key ${cacheKey}. Rebuild with "cad ctx cache warm --index".`
              );
            }
            if (!loadedRetrieval.cacheHit) {
              throw new Error(
                `Retrieval cache miss for key ${cacheKey}. Rebuild with "cad ctx cache warm --index".`
              );
            }
            if (!loadedSemsearch.cacheHit) {
              throw new Error(
                `Semsearch embedding cache miss for key ${cacheKey}. Rebuild with "cad ctx cache warm --index --embeddings --dims 512".`
              );
            }
            effectiveLoadMode = 'index';
          } else {
            const misses = [
              !loadedIndex.cacheHit,
              !loadedRetrieval.cacheHit,
              !loadedSemsearch.cacheHit
            ].filter(Boolean).length;
            if (misses === 0) {
              effectiveLoadMode = 'index';
            } else {
              effectiveLoadMode = 'full';
              derivedCacheFallbackRecomputes += misses;
            }
          }
        } else {
          effectiveLoadMode = 'full';
        }

        let contextUnits: ParsedContextUnit[] = [];
        let contextUnitsForMetrics: ContextUnit[] = [];
        let indexUnits: ContextCompiledIndexUnit[] = [];
        let indexEntriesById = new Map<string, ContextCompiledIndexUnit>();
        let retrievalCaches: ReturnType<typeof precomputeRetrievalCorpusCaches>;
        let embeddingCache: ReturnType<typeof precomputeSemanticEmbeddings>;
        let activeGoals: Array<{ id: string; statement: string; related_context: string[] }> = [];
        let componentCatalog: Awaited<ReturnType<ComponentStore['list']>> = [];
        let goalsForMetrics: Awaited<ReturnType<GoalStore['list']>> = [];
        let decisionsForMetrics: Awaited<ReturnType<DecisionHistoryStore['list']>> = [];
        let invariantsForMetrics: Awaited<ReturnType<InvariantStore['list']>> = [];
        let componentsForMetrics: Awaited<ReturnType<ComponentStore['list']>> = [];
        let iterationsForMetrics: Awaited<ReturnType<IterationStore['list']>> = [];

        if (effectiveLoadMode === 'index') {
          if (!cacheKey) {
            throw new Error('Index load mode requires a context cache key');
          }
          if (!loadedIndex?.cacheHit || !loadedRetrieval?.cacheHit || !loadedSemsearch?.cacheHit) {
            throw new Error('Index load mode requires warm index, retrieval, and semsearch caches');
          }
          indexUnits = loadedIndex.units;
          indexEntriesById = new Map(indexUnits.map((unit) => [unit.id, unit]));
          contextUnits = indexUnits.map((entry) => toParsedUnitFromCompiledIndex(entry));
          contextUnitsForMetrics = indexUnits.map((entry) => toContextUnitFromCompiledIndex(entry));
          retrievalCaches = loadedRetrieval.caches;
          embeddingCache = loadedSemsearch.cache;

          [
            goalsForMetrics,
            decisionsForMetrics,
            invariantsForMetrics,
            componentsForMetrics,
            iterationsForMetrics
          ] = await Promise.all([
            new GoalStore({
              registryPath: path.join(layout.registriesRoot, 'goals_registry.md')
            }).list(),
            new DecisionHistoryStore({
              historyPath: path.join(layout.registriesRoot, 'decision_history.md')
            }).list(),
            new InvariantStore({
              registryPath: path.join(layout.registriesRoot, 'invariants_registry.md')
            }).list(),
            new ComponentStore({
              registryPath: path.join(layout.registriesRoot, 'component_registry.md')
            }).list(),
            new IterationStore({ rootDir: layout.iterationsRoot }).list()
          ]);
          componentCatalog = componentsForMetrics;
          activeGoals = goalsForMetrics
            .filter((goal) => goal.status === 'active')
            .map((goal) => ({
              id: goal.id,
              statement: goal.statement,
              related_context: goal.related_context
            }));
        } else {
          const snapshotResult =
            preloadedSnapshotResult ?? (await loadStoreSnapshot(snapshotOptions));
          initialStoreSnapshotCacheHit = snapshotResult.cacheHit;
          storeSnapshotCacheHit = snapshotResult.cacheHit;
          cacheKey = snapshotResult.snapshot.fingerprint_key;
          fingerprintStrategy = snapshotResult.snapshot.fingerprint_strategy;
          const payload = snapshotResult.snapshot.payload;

          contextUnits = payload.context_units;
          contextUnitsForMetrics = payload.context_units;
          goalsForMetrics = payload.goals;
          decisionsForMetrics = payload.decisions;
          invariantsForMetrics = payload.invariants;
          componentsForMetrics = payload.components;
          iterationsForMetrics = payload.iterations;
          activeGoals = payload.goals
            .filter((goal) => goal.status === 'active')
            .map((goal) => ({
              id: goal.id,
              statement: goal.statement,
              related_context: goal.related_context
            }));
          componentCatalog = payload.components;
          retrievalCaches = precomputeRetrievalCorpusCaches(payload.context_units);
          embeddingCache = precomputeSemanticEmbeddings(payload.context_units, 512);
        }

        const incrementalRefreshMarker = '# cad-perf:incremental-refresh';
        const incrementalRefreshTargetPath = options.measureIncrementalRefresh
          ? effectiveLoadMode === 'index'
            ? resolveIndexedUnitFile(projectRoot, indexUnits.at(0)?.meta.file ?? '')
            : contextUnits.at(0)?.__meta.file
          : undefined;
        const mutateIncrementalRefreshTarget = async (): Promise<void> => {
          if (!incrementalRefreshTargetPath || incrementalRefreshTargetPath.trim().length === 0)
            return;
          const original = await fs.readFile(incrementalRefreshTargetPath, 'utf8');
          const trimmed = original.trimEnd();
          const mutated = trimmed.endsWith(incrementalRefreshMarker)
            ? `${trimmed.slice(0, -incrementalRefreshMarker.length).trimEnd()}\n`
            : `${trimmed}\n${incrementalRefreshMarker}\n`;
          await fs.writeFile(incrementalRefreshTargetPath, mutated, 'utf8');
          try {
            await loadStoreSnapshot(snapshotOptions);
          } finally {
            await fs.writeFile(incrementalRefreshTargetPath, original, 'utf8');
          }
        };

        const dirtyTransitionMarker = '# cad-perf:git-dirty-transition';
        const dirtyTransitionCachePath = '.cad/cache/store-snapshot.perf.git-tree.json';
        const dirtyTransitionTargetPath = options.measureGitDirtyTransition
          ? effectiveLoadMode === 'index'
            ? resolveIndexedUnitFile(
                projectRoot,
                (
                  indexUnits.find((unit) =>
                    unit.meta.file.replaceAll('\\', '/').includes('Context/units/')
                  ) ?? indexUnits.at(0)
                )?.meta.file ?? ''
              )
            : (
                contextUnits.find((unit) =>
                  unit.__meta.file.replaceAll('\\', '/').includes('Context/units/')
                ) ?? contextUnits.at(0)
              )?.__meta.file
          : undefined;

        let dirtyTransitionSkipReason: string | undefined;
        if (options.measureGitDirtyTransition) {
          if (!dirtyTransitionTargetPath || dirtyTransitionTargetPath.trim().length === 0) {
            dirtyTransitionSkipReason = 'No context file found to mutate.';
          } else {
            try {
              const warm = await loadStoreSnapshot({
                ...snapshotOptions,
                cachePath: dirtyTransitionCachePath,
                fingerprintStrategy: 'git-tree',
                cachePolicy: 'read-write',
                forceRefresh: true
              });
              if (warm.snapshot.fingerprint_strategy !== 'git-tree') {
                dirtyTransitionSkipReason =
                  'Git-tree fingerprints unavailable (repo not clean, git missing, or fingerprints forced to stat).';
              }
            } catch (error) {
              dirtyTransitionSkipReason = `Unable to prepare git-tree snapshot: ${error instanceof Error ? error.message : String(error)}`;
            }
          }
        }

        const runDirtyTransition = async (): Promise<void> => {
          if (!dirtyTransitionTargetPath || dirtyTransitionTargetPath.trim().length === 0) return;
          const original = await fs.readFile(dirtyTransitionTargetPath, 'utf8');
          const mutated = `${original.trimEnd()}\n${dirtyTransitionMarker}\n`;
          await fs.writeFile(dirtyTransitionTargetPath, mutated, 'utf8');
          try {
            await loadStoreSnapshot({
              ...snapshotOptions,
              cachePath: dirtyTransitionCachePath,
              fingerprintStrategy: 'git-tree',
              cachePolicy: 'read-only'
            });
          } finally {
            await fs.writeFile(dirtyTransitionTargetPath, original, 'utf8');
          }
        };
        let contextIterChecksum = 0;
        const acceptanceBenchUnits = contextUnits.slice(0, Math.min(contextUnits.length, 128));
        const acceptanceBenchEvents =
          acceptanceBenchUnits.length >= 2
            ? acceptanceBenchUnits
                .slice(0, Math.min(acceptanceBenchUnits.length, 64))
                .map((unit, index) => {
                  const rejected = acceptanceBenchUnits[(index + 1) % acceptanceBenchUnits.length];
                  return {
                    id: `FDB-BENCH-${String(index + 1).padStart(3, '0')}`,
                    accepted_ids: [unit.id],
                    rejected_ids: rejected ? [rejected.id] : []
                  };
                })
            : [];
        const graphInput = {
          context_units: contextUnits.map((unit) => ({
            id: unit.id,
            type: unit.type,
            related: unit.related,
            scope_components: unit.scope.components
          })),
          goals: goalsForMetrics.map((goal) => ({
            id: goal.id,
            status: goal.status,
            related_context: goal.related_context
          })),
          decisions: decisionsForMetrics.map((decision) => ({
            id: decision.id,
            status: decision.status,
            type: decision.type
          })),
          invariants: invariantsForMetrics.map((invariant) => ({
            id: invariant.id,
            category: invariant.category,
            severity: invariant.violation.severity
          })),
          components: componentsForMetrics.map((component) => ({
            id: component.id,
            status: component.status,
            dependencies: component.relationships.dependencies,
            related: component.relationships.related
          })),
          iterations: iterationsForMetrics.map((iteration) => ({
            id: iteration.id,
            status: iteration.status,
            goals_served: iteration.goals_served,
            decisions_created: iteration.decisions_created,
            components_touched: iteration.components_touched,
            context_updated: iteration.context_updated
          }))
        };
        const planGraphMetrics = computeGraphMetrics(buildCognitionGraph(graphInput));
        const plannerGoals = goalsForMetrics
          .filter((goal) => goal.status === 'active')
          .map((goal) => ({ id: goal.id, statement: goal.statement }));
        const plannerInvariants = invariantsForMetrics.map((invariant) => ({
          id: invariant.id,
          category: invariant.category,
          severity: invariant.violation.severity,
          statement: invariant.statement.informal
        }));
        const plannerComponents = componentsForMetrics.map((component) => ({
          id: component.id,
          status: component.status,
          dependencies: component.relationships.dependencies
        }));

        const runPackage = async (
          strategy: 'legacy' | 'hybrid-v2' | 'adaptive-v1' | 'adaptive-v2'
        ): Promise<void> => {
          const task =
            strategy === 'adaptive-v1' || strategy === 'adaptive-v2'
              ? 'benchmark adaptive retrieval strategy'
              : 'benchmark invariant checks';
          if (effectiveLoadMode === 'index') {
            const plan = buildContextPackagePlan({
              units: contextUnits,
              task,
              goals: activeGoals,
              layer: 3,
              budgetChars: 4000,
              maxUnits: 20,
              strategy,
              ...(strategy === 'adaptive-v1' || strategy === 'adaptive-v2'
                ? { componentCatalog }
                : {}),
              haystackCache: retrievalCaches.haystackCache,
              tokenDocumentFrequency: retrievalCaches.token_df,
              relatedGraph: retrievalCaches.related_graph,
              costCharsById: retrievalCaches.cost_chars_by_id,
              corpusIndex: retrievalCaches.index
            });
            const materialized = await materializeContextUnitsById({
              projectRoot,
              contextRoot: layout.contextRoot,
              indexEntriesById,
              ids: plan.units.map((entry) => entry.id)
            });
            materializeContextPackageFromPlan({
              plan,
              unitsById: materialized
            });
            return;
          }

          buildContextPackage({
            units: contextUnits,
            task,
            goals: activeGoals,
            layer: 3,
            budgetChars: 4000,
            maxUnits: 20,
            strategy,
            ...(strategy === 'adaptive-v1' || strategy === 'adaptive-v2'
              ? { componentCatalog }
              : {}),
            haystackCache: retrievalCaches.haystackCache,
            tokenDocumentFrequency: retrievalCaches.token_df,
            relatedGraph: retrievalCaches.related_graph,
            costCharsById: retrievalCaches.cost_chars_by_id,
            corpusIndex: retrievalCaches.index
          });
        };

        const runSemsearchRankOnly = (): void => {
          if (effectiveLoadMode === 'index') {
            semanticSearchContextIndexUnits(indexUnits, 'goal alignment', {
              limit: 10,
              dims: 512,
              embeddingCache
            });
            return;
          }
          semanticSearchContextUnits(contextUnits, 'goal alignment', {
            limit: 10,
            dims: 512,
            embeddingCache
          });
        };

        const runSemsearchMaterialize = async (): Promise<void> => {
          if (effectiveLoadMode === 'index') {
            const ranked = semanticSearchContextIndexUnits(indexUnits, 'goal alignment', {
              limit: 10,
              dims: 512,
              embeddingCache
            });
            await materializeContextUnitsById({
              projectRoot,
              contextRoot: layout.contextRoot,
              indexEntriesById,
              ids: ranked.map((entry) => entry.id)
            });
            return;
          }
          semanticSearchContextUnits(contextUnits, 'goal alignment', {
            limit: 10,
            dims: 512,
            embeddingCache
          });
        };

        const operations: Array<
          | { name: string; fn: () => void | Promise<void> }
          | { name: string; skipped: true; reason: string }
        > = [
          {
            name: 'store_snapshot_load',
            fn: async () => {
              await loadStoreSnapshot(snapshotOptions);
            }
          },
          {
            name: 'store_snapshot_refresh',
            fn: async () => {
              await loadStoreSnapshot({ ...snapshotOptions, forceRefresh: true });
            }
          },
          ...(incrementalRefreshTargetPath
            ? [
                {
                  name: 'store_snapshot_incremental_refresh',
                  fn: async () => {
                    await mutateIncrementalRefreshTarget();
                  }
                }
              ]
            : []),
          ...(options.measureGitDirtyTransition
            ? dirtyTransitionSkipReason
              ? [
                  {
                    name: 'store_snapshot_dirty_transition',
                    skipped: true as const,
                    reason: dirtyTransitionSkipReason
                  }
                ]
              : [
                  {
                    name: 'store_snapshot_dirty_transition',
                    fn: async () => {
                      await runDirtyTransition();
                    }
                  }
                ]
            : []),
          {
            name: 'context_units_iterate',
            fn: () => {
              let checksum = 0;
              for (const unit of contextUnits) {
                checksum +=
                  unit.id.length +
                  unit.type.length +
                  unit.scope.level.length +
                  unit.scope.components.length +
                  unit.scope.applies_to.length +
                  unit.related.length +
                  unit.statement.length;
              }
              contextIterChecksum = checksum;
            }
          },
          {
            name: 'ctx_package_legacy',
            fn: async () => runPackage('legacy')
          },
          {
            name: 'ctx_package_hybrid_v2',
            fn: async () => runPackage('hybrid-v2')
          },
          {
            name: 'ctx_package_adaptive_v1',
            fn: async () => runPackage('adaptive-v1')
          },
          {
            name: 'ctx_package_adaptive_v2',
            fn: async () => runPackage('adaptive-v2')
          },
          {
            name: 'ctx_semsearch_rank',
            fn: () => runSemsearchRankOnly()
          },
          {
            name: 'ctx_semsearch_materialize',
            fn: async () => runSemsearchMaterialize()
          },
          {
            name: 'ctx_semsearch',
            fn: async () => runSemsearchMaterialize()
          },
          {
            name: 'acceptance_model_fit',
            fn: () => {
              fitAcceptanceModel(
                acceptanceBenchEvents,
                acceptanceBenchUnits.map((unit) => ({
                  id: unit.id,
                  type: unit.type,
                  components: unit.scope.components.map((component) =>
                    component.trim().toLowerCase()
                  ),
                  tags: unit.tags.map((tag) => tag.trim().toLowerCase())
                }))
              );
            }
          },
          {
            name: 'graph_build',
            fn: () => {
              const graph = buildCognitionGraph(graphInput);
              computeGraphMetrics(graph);
            }
          },
          {
            name: 'plan_task',
            fn: () => {
              planTask({
                task: 'Benchmark deterministic planning path',
                goals: plannerGoals,
                invariants: plannerInvariants,
                components: plannerComponents,
                graphMetrics: {
                  orphan_context_ids: planGraphMetrics.orphan_context_ids,
                  hotspots: planGraphMetrics.hotspots.map((hotspot) => ({
                    id: hotspot.id,
                    total_degree: hotspot.total_degree
                  }))
                }
              });
            }
          },
          {
            name: 'metrics',
            fn: () => {
              computeMetricsSummary({
                context_units: contextUnitsForMetrics,
                goals: goalsForMetrics,
                decisions: decisionsForMetrics,
                invariants: invariantsForMetrics,
                components: componentsForMetrics,
                iterations: iterationsForMetrics
              });
            }
          },
          {
            name: 'check',
            fn: async () => {
              await collectInvariantCheckResults({ useCache: true });
            }
          }
        ];

        const reports: BenchOperationReport[] = [];
        for (const op of operations) {
          if ('fn' in op) {
            reports.push(await benchmarkOperation(op.name, op.fn, iterations, warmup));
          } else {
            reports.push(skippedOperationReport(op.name, op.reason, iterations, warmup));
          }
        }
        void contextIterChecksum;

        const report: BenchReport = {
          generated_at: new Date().toISOString(),
          iterations,
          warmup,
          cache_hit: initialStoreSnapshotCacheHit,
          load_mode: effectiveLoadMode,
          fingerprint_strategy: fingerprintStrategy,
          cache_policy: cachePolicy,
          cache: {
            key: cacheKey,
            store_snapshot_cache_hit: storeSnapshotCacheHit,
            context_index_cache_hit: contextIndexCacheHit,
            retrieval_corpus_cache_hit: retrievalCorpusCacheHit,
            semsearch_embedding_cache_hit: semsearchEmbeddingCacheHit,
            derived_cache_eligible_reads: derivedCacheEligibleReads,
            derived_cache_fallback_recomputes: derivedCacheFallbackRecomputes,
            derived_recompute_rate:
              derivedCacheEligibleReads > 0
                ? derivedCacheFallbackRecomputes / derivedCacheEligibleReads
                : 0,
            derived_cache_write_attempts: derivedCacheWriteAttempts,
            derived_cache_write_successes: derivedCacheWriteSuccesses,
            derived_cache_write_failures: derivedCacheWriteFailures
          },
          operations: reports
        };

        if (options.out) {
          const outPath = resolvePathFromProjectRoot(projectRoot, options.out);
          await fs.mkdir(path.dirname(outPath), { recursive: true });
          await fs.writeFile(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
        }

        if (assertP95 !== undefined) {
          const offenders = reports.filter((item) => item.stats.p95_ms > assertP95);
          if (offenders.length > 0) {
            process.stderr.write(`P95 threshold failed (> ${assertP95}ms):\n`);
            for (const item of offenders) {
              process.stderr.write(`- ${item.name}: p95=${item.stats.p95_ms.toFixed(2)}ms\n`);
            }
            process.exitCode = 1;
          }
        }

        if (options.json) {
          process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
          return;
        }

        process.stdout.write(
          `Perf bench: iterations=${iterations}, warmup=${warmup}, load_mode=${effectiveLoadMode}, cache_hit=${initialStoreSnapshotCacheHit}, fingerprint_strategy=${fingerprintStrategy}, cache_policy=${cachePolicy}\n`
        );
        for (const item of reports) {
          if (item.skipped) {
            process.stdout.write(`${item.name}\tSKIPPED\t${item.skip_reason ?? ''}\n`);
            continue;
          }
          process.stdout.write(
            `${item.name}\tavg=${item.stats.avg_ms.toFixed(2)}ms\tp95=${item.stats.p95_ms.toFixed(2)}ms\tmin=${item.stats.min_ms.toFixed(2)}ms\tmax=${item.stats.max_ms.toFixed(2)}ms\trss_p95=${item.rss_mb.p95_mb.toFixed(2)}MB\n`
          );
        }
        if (options.out) {
          process.stdout.write(
            `Wrote ${path.relative(projectRoot, resolvePathFromProjectRoot(projectRoot, options.out))}\n`
          );
        }
      }
    );

  return cmd;
}
