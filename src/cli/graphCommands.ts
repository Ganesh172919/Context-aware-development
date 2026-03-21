import { Command } from 'commander';
import path from 'node:path';
import process from 'node:process';
import fs from 'node:fs/promises';
import { buildCognitionState, type CognitionRuntimeSignals } from '../cognition/kernel.js';
import {
  queryGraphNeighbors,
  type CognitionGraph,
  type CognitionGraphMetrics
} from '../cognition/graph.js';
import { listContextSuggestions } from '../context-engine/contextSuggestion.js';
import {
  clearGraphCachesForKey,
  gcGraphCaches,
  getGraphCacheStatus,
  loadGraphCache,
  warmGraphCache
} from '../runtime/graphCache.js';
import { readRetrievalFeedbackEvents } from '../runtime/feedbackStore.js';
import { resolveCachePolicy, type CachePolicy } from '../runtime/cachePolicy.js';
import { resolveProjectLayout, resolvePathFromProjectRoot } from '../runtime/projectLayout.js';
import { loadStoreSnapshot, type StoreSnapshot } from '../runtime/storeCache.js';
import { listTaskSessions } from '../runtime/taskSession.js';

function parsePositiveInt(raw: string, flag: string): number {
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`Invalid ${flag} ${raw}; expected a positive integer`);
  }
  return value;
}

async function loadRuntimeSignalsWithOverrides(options: {
  projectRoot: string;
  sessionsDir?: string;
  feedbackFile?: string;
  suggestionsDir?: string;
}): Promise<CognitionRuntimeSignals> {
  const [sessions, feedbackEvents, suggestions] = await Promise.all([
    listTaskSessions({
      projectRoot: options.projectRoot,
      ...(options.sessionsDir ? { sessionsDir: options.sessionsDir } : {})
    }).catch(() => []),
    readRetrievalFeedbackEvents({
      projectRoot: options.projectRoot,
      ...(options.feedbackFile ? { filePath: options.feedbackFile } : {})
    }).catch(() => []),
    listContextSuggestions({
      projectRoot: options.projectRoot,
      ...(options.suggestionsDir ? { suggestionsDir: options.suggestionsDir } : {})
    }).catch(() => [])
  ]);

  return {
    task_sessions: sessions.map((session) => ({
      id: session.id,
      status: session.status,
      context_package_ids: session.context_package_ids,
      context_ids: session.context_ids
    })),
    feedback_events: feedbackEvents.map((event) => ({
      id: event.id,
      accepted_ids: event.accepted_ids,
      rejected_ids: event.rejected_ids
    })),
    suggestions: suggestions.map((suggestion) => ({
      id: suggestion.id,
      status: suggestion.status,
      draft_related: suggestion.draft.related,
      ...(suggestion.resolution?.applied_context_id
        ? { applied_context_id: suggestion.resolution.applied_context_id }
        : {})
    }))
  };
}

async function loadSnapshot(
  layout: Awaited<ReturnType<typeof resolveProjectLayout>>
): Promise<StoreSnapshot> {
  const snapshot = await loadStoreSnapshot({
    projectRoot: layout.projectRoot,
    ...(layout.manifest ? { storeRoots: layout.manifest.stores } : {})
  });
  return snapshot.snapshot;
}

async function resolveGraphArtifacts(options: {
  snapshot: StoreSnapshot;
  projectRoot: string;
  includeRuntime: boolean;
  runtimeSignals?: CognitionRuntimeSignals;
  cacheEnabled: boolean;
  cachePolicy: CachePolicy;
}): Promise<{
  graph: CognitionGraph;
  metrics: CognitionGraphMetrics;
  cacheHit: boolean | null;
}> {
  const cognitionSnapshot = {
    fingerprint_key: options.snapshot.fingerprint_key,
    payload: options.snapshot.payload
  };
  if (options.includeRuntime) {
    const withRuntime = buildCognitionState({
      snapshot: cognitionSnapshot,
      ...(options.runtimeSignals ? { runtime: options.runtimeSignals } : {}),
      options: { includeRuntimeInGraph: true }
    });
    return { graph: withRuntime.graph, metrics: withRuntime.metrics, cacheHit: null };
  }

  if (options.cacheEnabled) {
    const loaded = await loadGraphCache({
      key: options.snapshot.fingerprint_key,
      projectRoot: options.projectRoot
    });
    if (loaded.cacheHit) {
      return {
        graph: loaded.graph,
        metrics: loaded.metrics,
        cacheHit: true
      };
    }
    const cold = buildCognitionState({
      snapshot: cognitionSnapshot,
      options: { includeRuntimeInGraph: false }
    });
    if (options.cachePolicy === 'read-write') {
      try {
        await warmGraphCache({
          key: options.snapshot.fingerprint_key,
          graph: cold.graph,
          metrics: cold.metrics,
          projectRoot: options.projectRoot,
          cachePolicy: options.cachePolicy
        });
      } catch {
        // Non-fatal: command continues with computed graph.
      }
    }
    return {
      graph: cold.graph,
      metrics: cold.metrics,
      cacheHit: false
    };
  }

  const uncached = buildCognitionState({
    snapshot: cognitionSnapshot,
    options: { includeRuntimeInGraph: false }
  });
  return { graph: uncached.graph, metrics: uncached.metrics, cacheHit: null };
}

export function createGraphCommands(): Command {
  const cmd = new Command('graph').description('[experimental] Typed cognition graph tools');

  cmd
    .command('build')
    .description('Build typed cognition graph from stores')
    .option('--out <path>', 'Write graph JSON to file')
    .option('--no-runtime', 'Exclude task sessions, feedback, and suggestions')
    .option('--sessions-dir <path>', 'Task session directory (default: .cad/task-sessions)')
    .option('--feedback-file <path>', 'Feedback JSONL path (default: .cad/feedback/events.jsonl)')
    .option('--suggestions-dir <path>', 'Suggestions directory (default: .cad/suggestions)')
    .option('--no-cache', 'Disable persistent graph cache lookup for store-only graph builds')
    .option(
      '--cache-policy <policy>',
      'Cache policy: read-write|read-only (default: CAD_CACHE_POLICY or read-write)'
    )
    .option('--json', 'Output graph as JSON')
    .action(
      async (options: {
        out?: string;
        runtime?: boolean;
        sessionsDir?: string;
        feedbackFile?: string;
        suggestionsDir?: string;
        cache?: boolean;
        cachePolicy?: string;
        json?: boolean;
      }) => {
        const layout = await resolveProjectLayout();
        const snapshot = await loadSnapshot(layout);
        const includeRuntime = options.runtime !== false;
        const cachePolicy = resolveCachePolicy(options.cachePolicy);
        const runtimeSignals = includeRuntime
          ? await loadRuntimeSignalsWithOverrides({
              projectRoot: layout.projectRoot,
              ...(options.sessionsDir ? { sessionsDir: options.sessionsDir } : {}),
              ...(options.feedbackFile ? { feedbackFile: options.feedbackFile } : {}),
              ...(options.suggestionsDir ? { suggestionsDir: options.suggestionsDir } : {})
            })
          : undefined;
        const artifacts = await resolveGraphArtifacts({
          snapshot,
          projectRoot: layout.projectRoot,
          includeRuntime,
          ...(runtimeSignals ? { runtimeSignals } : {}),
          cacheEnabled: options.cache !== false,
          cachePolicy
        });

        if (options.out) {
          const outPath = resolvePathFromProjectRoot(layout.projectRoot, options.out);
          await fs.mkdir(path.dirname(outPath), { recursive: true });
          await fs.writeFile(outPath, `${JSON.stringify(artifacts.graph, null, 2)}\n`, 'utf8');
        }

        if (options.json) {
          process.stdout.write(`${JSON.stringify(artifacts.graph, null, 2)}\n`);
          return;
        }
        const cacheSuffix =
          artifacts.cacheHit === null ? '' : `, cache_hit=${artifacts.cacheHit ? 'true' : 'false'}`;
        process.stdout.write(
          `Graph built: nodes=${artifacts.graph.nodes.length}, edges=${artifacts.graph.edges.length}${cacheSuffix}${options.out ? `, out=${options.out}` : ''}\n`
        );
      }
    );

  cmd
    .command('stats')
    .description('Compute cognition graph metrics')
    .option('--no-runtime', 'Exclude task sessions, feedback, and suggestions')
    .option('--sessions-dir <path>', 'Task session directory (default: .cad/task-sessions)')
    .option('--feedback-file <path>', 'Feedback JSONL path (default: .cad/feedback/events.jsonl)')
    .option('--suggestions-dir <path>', 'Suggestions directory (default: .cad/suggestions)')
    .option('--no-cache', 'Disable persistent graph cache lookup for store-only graph stats')
    .option(
      '--cache-policy <policy>',
      'Cache policy: read-write|read-only (default: CAD_CACHE_POLICY or read-write)'
    )
    .option('--json', 'Output as JSON')
    .action(
      async (options: {
        runtime?: boolean;
        sessionsDir?: string;
        feedbackFile?: string;
        suggestionsDir?: string;
        cache?: boolean;
        cachePolicy?: string;
        json?: boolean;
      }) => {
        const layout = await resolveProjectLayout();
        const snapshot = await loadSnapshot(layout);
        const includeRuntime = options.runtime !== false;
        const cachePolicy = resolveCachePolicy(options.cachePolicy);
        const runtimeSignals = includeRuntime
          ? await loadRuntimeSignalsWithOverrides({
              projectRoot: layout.projectRoot,
              ...(options.sessionsDir ? { sessionsDir: options.sessionsDir } : {}),
              ...(options.feedbackFile ? { feedbackFile: options.feedbackFile } : {}),
              ...(options.suggestionsDir ? { suggestionsDir: options.suggestionsDir } : {})
            })
          : undefined;
        const artifacts = await resolveGraphArtifacts({
          snapshot,
          projectRoot: layout.projectRoot,
          includeRuntime,
          ...(runtimeSignals ? { runtimeSignals } : {}),
          cacheEnabled: options.cache !== false,
          cachePolicy
        });
        const suggestionCount = runtimeSignals?.suggestions?.length ?? 0;
        const suggestionsWithRelatedCount =
          runtimeSignals?.suggestions?.filter((suggestion) => suggestion.draft_related.length > 0)
            .length ?? 0;

        if (options.json) {
          process.stdout.write(
            `${JSON.stringify(
              {
                graph: { nodes: artifacts.graph.nodes.length, edges: artifacts.graph.edges.length },
                metrics: artifacts.metrics,
                quality: {
                  suggestion_related_edges_total: artifacts.metrics.edge_counts.SUG_DRAFT_RELATED,
                  suggestions_with_related_rate:
                    suggestionCount > 0 ? suggestionsWithRelatedCount / suggestionCount : 0
                },
                ...(artifacts.cacheHit !== null ? { cache_hit: artifacts.cacheHit } : {})
              },
              null,
              2
            )}\n`
          );
          return;
        }
        const cacheSuffix =
          artifacts.cacheHit === null ? '' : `, cache_hit=${artifacts.cacheHit ? 'true' : 'false'}`;
        process.stdout.write(
          `Graph stats: nodes=${artifacts.graph.nodes.length}, edges=${artifacts.graph.edges.length}, orphan_ctx=${artifacts.metrics.orphan_context_ids.length}${cacheSuffix}\n`
        );
      }
    );

  cmd
    .command('neighbors')
    .description('Query graph neighbors around a node')
    .argument('<id>', 'Node id (e.g., CTX-001)')
    .option('--depth <n>', 'Traversal depth', '1')
    .option('--no-runtime', 'Exclude task sessions, feedback, and suggestions')
    .option('--sessions-dir <path>', 'Task session directory (default: .cad/task-sessions)')
    .option('--feedback-file <path>', 'Feedback JSONL path (default: .cad/feedback/events.jsonl)')
    .option('--suggestions-dir <path>', 'Suggestions directory (default: .cad/suggestions)')
    .option('--no-cache', 'Disable persistent graph cache lookup for store-only graph queries')
    .option(
      '--cache-policy <policy>',
      'Cache policy: read-write|read-only (default: CAD_CACHE_POLICY or read-write)'
    )
    .option('--json', 'Output as JSON')
    .action(
      async (
        id: string,
        options: {
          depth: string;
          runtime?: boolean;
          sessionsDir?: string;
          feedbackFile?: string;
          suggestionsDir?: string;
          cache?: boolean;
          cachePolicy?: string;
          json?: boolean;
        }
      ) => {
        const layout = await resolveProjectLayout();
        const snapshot = await loadSnapshot(layout);
        const depth = parsePositiveInt(options.depth, '--depth');
        const includeRuntime = options.runtime !== false;
        const cachePolicy = resolveCachePolicy(options.cachePolicy);
        const runtimeSignals = includeRuntime
          ? await loadRuntimeSignalsWithOverrides({
              projectRoot: layout.projectRoot,
              ...(options.sessionsDir ? { sessionsDir: options.sessionsDir } : {}),
              ...(options.feedbackFile ? { feedbackFile: options.feedbackFile } : {}),
              ...(options.suggestionsDir ? { suggestionsDir: options.suggestionsDir } : {})
            })
          : undefined;
        const artifacts = await resolveGraphArtifacts({
          snapshot,
          projectRoot: layout.projectRoot,
          includeRuntime,
          ...(runtimeSignals ? { runtimeSignals } : {}),
          cacheEnabled: options.cache !== false,
          cachePolicy
        });
        const result = queryGraphNeighbors(artifacts.graph, id, depth);
        if (options.json) {
          process.stdout.write(
            `${JSON.stringify(
              {
                ...result,
                ...(artifacts.cacheHit !== null ? { cache_hit: artifacts.cacheHit } : {})
              },
              null,
              2
            )}\n`
          );
          return;
        }
        const cacheSuffix =
          artifacts.cacheHit === null ? '' : `, cache_hit=${artifacts.cacheHit ? 'true' : 'false'}`;
        process.stdout.write(
          `Neighbors: id=${result.start_id}, depth=${result.depth}, nodes=${result.nodes.length}, edges=${result.edges.length}${cacheSuffix}\n`
        );
      }
    );

  const cacheCmd = cmd.command('cache').description('Manage store-only cognition graph cache');

  cacheCmd
    .command('warm')
    .description('Warm store-only graph cache for the current store fingerprint')
    .option(
      '--cache-policy <policy>',
      'Cache policy: read-write|read-only (default: CAD_CACHE_POLICY or read-write)'
    )
    .option('--json', 'Output as JSON')
    .action(async (options: { cachePolicy?: string; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const snapshot = await loadSnapshot(layout);
      const cachePolicy = resolveCachePolicy(options.cachePolicy);
      const state = buildCognitionState({
        snapshot: {
          fingerprint_key: snapshot.fingerprint_key,
          payload: snapshot.payload
        },
        options: { includeRuntimeInGraph: false }
      });

      if (cachePolicy === 'read-only') {
        const status = await getGraphCacheStatus({
          key: snapshot.fingerprint_key,
          projectRoot: layout.projectRoot
        });
        if (options.json) {
          process.stdout.write(
            `${JSON.stringify(
              {
                key: snapshot.fingerprint_key,
                cache_policy: cachePolicy,
                would_write: status.cache_path,
                nodes_count: state.graph.nodes.length,
                edges_count: state.graph.edges.length
              },
              null,
              2
            )}\n`
          );
          return;
        }
        process.stdout.write(
          `Cache policy is read-only; would write ${status.cache_path} (nodes=${state.graph.nodes.length}, edges=${state.graph.edges.length})\n`
        );
        return;
      }

      const warmed = await warmGraphCache({
        key: snapshot.fingerprint_key,
        graph: state.graph,
        metrics: state.metrics,
        projectRoot: layout.projectRoot,
        cachePolicy
      });

      if (options.json) {
        process.stdout.write(
          `${JSON.stringify(
            {
              key: warmed.key,
              cache_path: path.relative(layout.projectRoot, warmed.cachePath).replaceAll('\\', '/'),
              nodes_count: warmed.nodes_count,
              edges_count: warmed.edges_count
            },
            null,
            2
          )}\n`
        );
        return;
      }
      process.stdout.write(
        `Wrote graph cache: ${path.relative(layout.projectRoot, warmed.cachePath).replaceAll('\\', '/')} (nodes=${warmed.nodes_count}, edges=${warmed.edges_count})\n`
      );
    });

  cacheCmd
    .command('status')
    .description('Show graph cache status for the current store fingerprint')
    .option('--json', 'Output as JSON')
    .action(async (options: { json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const snapshot = await loadSnapshot(layout);
      const status = await getGraphCacheStatus({
        key: snapshot.fingerprint_key,
        projectRoot: layout.projectRoot
      });
      if (options.json) {
        process.stdout.write(
          `${JSON.stringify({ key: snapshot.fingerprint_key, graph: status }, null, 2)}\n`
        );
        return;
      }
      process.stdout.write(`Cache key: ${snapshot.fingerprint_key}\n`);
      process.stdout.write(`Graph: ${status.exists ? 'HIT' : 'MISS'} (${status.cache_path})\n`);
    });

  cacheCmd
    .command('clear')
    .description('Clear graph cache artifact for the current store fingerprint')
    .option(
      '--cache-policy <policy>',
      'Cache policy: read-write|read-only (default: CAD_CACHE_POLICY or read-write)'
    )
    .option('--json', 'Output as JSON')
    .action(async (options: { cachePolicy?: string; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const snapshot = await loadSnapshot(layout);
      const cachePolicy = resolveCachePolicy(options.cachePolicy);
      const removed = await clearGraphCachesForKey({
        key: snapshot.fingerprint_key,
        projectRoot: layout.projectRoot,
        cachePolicy
      });
      if (options.json) {
        process.stdout.write(
          `${JSON.stringify({ key: snapshot.fingerprint_key, removed }, null, 2)}\n`
        );
        return;
      }
      process.stdout.write(`Cache key: ${snapshot.fingerprint_key}\n`);
      if (removed.length === 0) {
        process.stdout.write('No graph cache artifacts removed.\n');
        return;
      }
      for (const item of removed) {
        process.stdout.write(`Removed ${item}\n`);
      }
    });

  cacheCmd
    .command('gc')
    .description('Garbage-collect stale graph cache artifacts')
    .option('--keep-days <n>', 'Keep artifacts newer than this many days', '14')
    .option(
      '--cache-policy <policy>',
      'Cache policy: read-write|read-only (default: CAD_CACHE_POLICY or read-write)'
    )
    .option('--json', 'Output as JSON')
    .action(async (options: { keepDays: string; cachePolicy?: string; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const snapshot = await loadSnapshot(layout);
      const keepDays = parsePositiveInt(options.keepDays, '--keep-days');
      const cachePolicy = resolveCachePolicy(options.cachePolicy);
      const result = await gcGraphCaches({
        key: snapshot.fingerprint_key,
        keepDays,
        projectRoot: layout.projectRoot,
        cachePolicy
      });
      if (options.json) {
        process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
        return;
      }
      process.stdout.write(
        `Cache key: ${result.key}, inspected=${result.inspected}, removed=${result.removed}, keep_days=${result.keep_days}\n`
      );
      if (result.removed_paths.length === 0) {
        process.stdout.write('No graph cache artifacts removed.\n');
        return;
      }
      for (const item of result.removed_paths) {
        process.stdout.write(`Removed ${item}\n`);
      }
    });

  return cmd;
}
