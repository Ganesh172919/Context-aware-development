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
  precomputeRetrievalCorpusCaches
} from '../context-engine/retrieval.js';
import {
  precomputeSemanticEmbeddings,
  semanticSearchContextUnits
} from '../context-engine/semanticSearch.js';
import { computeMetricsSummary } from '../analytics/metrics.js';
import { loadStoreSnapshot } from '../runtime/storeCache.js';
import { resolveProjectLayout, resolvePathFromProjectRoot } from '../runtime/projectLayout.js';
import { collectInvariantCheckResults } from './invariantCommands.js';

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
        const snapshotOptions = {
          projectRoot,
          ...(layout.manifest ? { storeRoots: layout.manifest.stores } : {})
        };

        const snapshotResult = await loadStoreSnapshot(snapshotOptions);
        const payload = snapshotResult.snapshot.payload;

        const activeGoals = payload.goals
          .filter((goal) => goal.status === 'active')
          .map((goal) => ({
            id: goal.id,
            statement: goal.statement,
            related_context: goal.related_context
          }));

        const retrievalCaches = precomputeRetrievalCorpusCaches(payload.context_units);
        const embeddingCache = precomputeSemanticEmbeddings(payload.context_units, 512);
        const componentCatalog = payload.components;
        const incrementalRefreshMarker = '# cad-perf:incremental-refresh';
        const incrementalRefreshTargetPath = options.measureIncrementalRefresh
          ? payload.context_units.at(0)?.__meta.file
          : undefined;
        const mutateIncrementalRefreshTarget = async (): Promise<void> => {
          if (!incrementalRefreshTargetPath) return;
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
              for (const unit of payload.context_units) {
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
            fn: () => {
              buildContextPackage({
                units: payload.context_units,
                task: 'benchmark invariant checks',
                goals: activeGoals,
                layer: 3,
                budgetChars: 4000,
                maxUnits: 20,
                strategy: 'legacy',
                haystackCache: retrievalCaches.haystackCache,
                tokenDocumentFrequency: retrievalCaches.token_df,
                relatedGraph: retrievalCaches.related_graph,
                costCharsById: retrievalCaches.cost_chars_by_id,
                corpusIndex: retrievalCaches.index
              });
            }
          },
          {
            name: 'ctx_package_hybrid_v2',
            fn: () => {
              buildContextPackage({
                units: payload.context_units,
                task: 'benchmark invariant checks',
                goals: activeGoals,
                layer: 3,
                budgetChars: 4000,
                maxUnits: 20,
                strategy: 'hybrid-v2',
                haystackCache: retrievalCaches.haystackCache,
                tokenDocumentFrequency: retrievalCaches.token_df,
                relatedGraph: retrievalCaches.related_graph,
                costCharsById: retrievalCaches.cost_chars_by_id,
                corpusIndex: retrievalCaches.index
              });
            }
          },
          {
            name: 'ctx_package_adaptive_v1',
            fn: () => {
              buildContextPackage({
                units: payload.context_units,
                task: 'benchmark adaptive retrieval strategy',
                goals: activeGoals,
                layer: 3,
                budgetChars: 4000,
                maxUnits: 20,
                strategy: 'adaptive-v1',
                componentCatalog,
                haystackCache: retrievalCaches.haystackCache,
                tokenDocumentFrequency: retrievalCaches.token_df,
                relatedGraph: retrievalCaches.related_graph,
                costCharsById: retrievalCaches.cost_chars_by_id,
                corpusIndex: retrievalCaches.index
              });
            }
          },
          {
            name: 'ctx_semsearch',
            fn: () => {
              semanticSearchContextUnits(payload.context_units, 'goal alignment', {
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
                context_units: payload.context_units,
                goals: payload.goals,
                decisions: payload.decisions,
                invariants: payload.invariants,
                components: payload.components,
                iterations: payload.iterations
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
          cache_hit: snapshotResult.cacheHit,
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
          `Perf bench: iterations=${iterations}, warmup=${warmup}, cache_hit=${snapshotResult.cacheHit}\n`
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
