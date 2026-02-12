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
import { loadContextIndexCache } from '../runtime/contextIndexCache.js';
import {
  loadRetrievalCorpusCache,
  loadSemsearchEmbeddingCache,
  resolveContextCacheKey
} from '../runtime/contextCache.js';
import { computeStoreFingerprints, loadStoreSnapshot } from '../runtime/storeCache.js';
import { resolveProjectLayout, resolvePathFromProjectRoot } from '../runtime/projectLayout.js';
import { collectInvariantCheckResults } from './invariantCommands.js';
import { parseContextLoadMode, type ContextLoadMode } from './loadMode.js';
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
  cache: {
    key: string | null;
    store_snapshot_cache_hit: boolean | null;
    context_index_cache_hit: boolean | null;
    retrieval_corpus_cache_hit: boolean | null;
    semsearch_embedding_cache_hit: boolean | null;
    derived_cache_eligible_reads: number;
    derived_cache_fallback_recomputes: number;
    derived_recompute_rate: number;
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
): Promise<string> {
  const fingerprints = await computeStoreFingerprints(projectRoot, storeRoots);
  return resolveContextCacheKey(fingerprints);
}

function resolveIndexedUnitFile(projectRoot: string, filePath: string): string {
  if (path.isAbsolute(filePath)) return filePath;
  return path.resolve(projectRoot, filePath);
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
    .option('--load-mode <mode>', 'Context load mode for package/semsearch paths: full|index|auto', 'auto')
    .option('--assert-p95 <ms>', 'Fail if any operation p95 exceeds this threshold (ms)')
    .option(
      '--measure-incremental-refresh',
      'Measure incremental store snapshot refresh by mutating one context unit file'
    )
    .option('--json', 'Output JSON')
    .option('--out <file>', 'Write JSON report to file')
    .action(
      async (options: {
        iterations: string;
        warmup: string;
        loadMode: string;
        assertP95?: string;
        measureIncrementalRefresh?: boolean;
        json?: boolean;
        out?: string;
      }) => {
        const iterations = parsePositiveInt(options.iterations, '--iterations');
        const warmup = parsePositiveInt(options.warmup, '--warmup');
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
          ...(layout.manifest ? { storeRoots: layout.manifest.stores } : {})
        };
        const includeDeprecated = false;

        let effectiveLoadMode: Exclude<ContextLoadMode, 'auto'> =
          requestedLoadMode === 'index' ? 'index' : 'full';
        let cacheKey: string | null = null;
        let initialStoreSnapshotCacheHit = false;
        let storeSnapshotCacheHit: boolean | null = null;
        let contextIndexCacheHit: boolean | null = null;
        let retrievalCorpusCacheHit: boolean | null = null;
        let semsearchEmbeddingCacheHit: boolean | null = null;
        let derivedCacheEligibleReads = 0;
        let derivedCacheFallbackRecomputes = 0;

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

        if (requestedLoadMode !== 'full') {
          cacheKey = await computeContextCacheKey(
            projectRoot,
            layout.manifest ? { ...layout.manifest.stores } : undefined
          );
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

          [goalsForMetrics, decisionsForMetrics, invariantsForMetrics, componentsForMetrics, iterationsForMetrics] =
            await Promise.all([
              new GoalStore({ registryPath: path.join(layout.registriesRoot, 'goals_registry.md') }).list(),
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
          const snapshotResult = await loadStoreSnapshot(snapshotOptions);
          initialStoreSnapshotCacheHit = snapshotResult.cacheHit;
          storeSnapshotCacheHit = snapshotResult.cacheHit;
          cacheKey = resolveContextCacheKey(snapshotResult.snapshot.fingerprints);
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
          if (!incrementalRefreshTargetPath || incrementalRefreshTargetPath.trim().length === 0) return;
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
        let contextIterChecksum = 0;

        const runPackage = async (strategy: 'legacy' | 'hybrid-v2' | 'adaptive-v1'): Promise<void> => {
          const task =
            strategy === 'adaptive-v1'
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
              ...(strategy === 'adaptive-v1' ? { componentCatalog } : {}),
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
            ...(strategy === 'adaptive-v1' ? { componentCatalog } : {}),
            haystackCache: retrievalCaches.haystackCache,
            tokenDocumentFrequency: retrievalCaches.token_df,
            relatedGraph: retrievalCaches.related_graph,
            costCharsById: retrievalCaches.cost_chars_by_id,
            corpusIndex: retrievalCaches.index
          });
        };

        const operations: Array<{ name: string; fn: () => void | Promise<void> }> = [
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
            name: 'ctx_semsearch',
            fn: async () => {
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
          reports.push(await benchmarkOperation(op.name, op.fn, iterations, warmup));
        }
        void contextIterChecksum;

        const report: BenchReport = {
          generated_at: new Date().toISOString(),
          iterations,
          warmup,
          cache_hit: initialStoreSnapshotCacheHit,
          load_mode: effectiveLoadMode,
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
                : 0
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
          `Perf bench: iterations=${iterations}, warmup=${warmup}, load_mode=${effectiveLoadMode}, cache_hit=${initialStoreSnapshotCacheHit}\n`
        );
        for (const item of reports) {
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
