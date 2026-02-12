import type { Command } from 'commander';
import path from 'node:path';
import process from 'node:process';
import {
  clearContextCachesForKey,
  gcContextCaches,
  getRetrievalCorpusCacheStatus,
  getSemsearchEmbeddingCacheStatus,
  warmRetrievalCorpusCache,
  warmSemsearchEmbeddingCache
} from '../../runtime/contextCache.js';
import {
  getContextIndexCacheStatus,
  warmContextIndexCache
} from '../../runtime/contextIndexCache.js';
import { resolveProjectLayout } from '../../runtime/projectLayout.js';
import {
  loadContextRuntimeWithLayout,
  parseContextIndexMode,
  parsePositiveIntOrThrow,
  resolveStoreRoot,
  writeIndex
} from './common.js';

export function registerContextIndexCacheCommands(cmd: Command): void {
  cmd
    .command('index')
    .description('Regenerate Context/index.md from stored context units')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--mode <mode>', 'Index output mode: markdown|json|both', 'markdown')
    .action(async (options: { root?: string; mode: string }) => {
      const layout = await resolveProjectLayout();
      const storeRoot = resolveStoreRoot(layout, options.root);
      const mode = parseContextIndexMode(options.mode);
      const wrote = await writeIndex(storeRoot, { mode });
      if (wrote.markdownPath) {
        process.stdout.write(`Wrote ${path.relative(layout.projectRoot, wrote.markdownPath)}\n`);
      }
      if (wrote.jsonPath) {
        process.stdout.write(`Wrote ${path.relative(layout.projectRoot, wrote.jsonPath)}\n`);
      }
    });

  const cacheCmd = cmd
    .command('cache')
    .description('Manage persistent retrieval/search caches for Context commands');

  cacheCmd
    .command('warm')
    .description('Warm retrieval caches for the current store fingerprint')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--include-deprecated', 'Build caches including deprecated units')
    .option('--index', 'Also warm compiled context index cache')
    .option('--embeddings', 'Also warm semsearch embedding cache')
    .option('--dims <n>', 'Embedding dimensions for semsearch cache', '512')
    .option('--json', 'Output as JSON')
    .action(
      async (options: {
        root?: string;
        includeDeprecated?: boolean;
        index?: boolean;
        embeddings?: boolean;
        dims: string;
        json?: boolean;
      }) => {
        const layout = await resolveProjectLayout();
        const storeRoot = resolveStoreRoot(layout, options.root);
        const runtime = await loadContextRuntimeWithLayout(layout, storeRoot);
        const includeDeprecated = options.includeDeprecated ?? false;
        const dims = parsePositiveIntOrThrow(options.dims, '--dims');
        const retrieval = await warmRetrievalCorpusCache({
          units: runtime.units,
          fingerprints: runtime.fingerprints,
          includeDeprecated,
          projectRoot: runtime.projectRoot
        });

        let contextIndex:
          | {
              key: string;
              cachePath: string;
              units_count: number;
              include_deprecated: boolean;
            }
          | undefined;
        if (options.index) {
          contextIndex = await warmContextIndexCache({
            units: runtime.units,
            fingerprints: runtime.fingerprints,
            includeDeprecated,
            projectRoot: runtime.projectRoot,
            contextRoot: storeRoot
          });
        }

        let embeddings:
          | {
              key: string;
              cachePath: string;
              dims: number;
              units_count: number;
              include_deprecated: boolean;
            }
          | undefined;
        if (options.embeddings) {
          embeddings = await warmSemsearchEmbeddingCache({
            units: runtime.units,
            fingerprints: runtime.fingerprints,
            dims,
            includeDeprecated,
            projectRoot: runtime.projectRoot
          });
        }

        if (options.json) {
          process.stdout.write(
            `${JSON.stringify(
              {
                key: runtime.cacheKey,
                retrieval: {
                  cache_path: path.relative(runtime.projectRoot, retrieval.cachePath).replaceAll('\\', '/'),
                  units_count: retrieval.units_count,
                  include_deprecated: retrieval.include_deprecated
                },
                ...(contextIndex
                  ? {
                      context_index: {
                        cache_path: path
                          .relative(runtime.projectRoot, contextIndex.cachePath)
                          .replaceAll('\\', '/'),
                        units_count: contextIndex.units_count,
                        include_deprecated: contextIndex.include_deprecated
                      }
                    }
                  : {}),
                ...(embeddings
                  ? {
                      semsearch: {
                        cache_path: path
                          .relative(runtime.projectRoot, embeddings.cachePath)
                          .replaceAll('\\', '/'),
                        dims: embeddings.dims,
                        units_count: embeddings.units_count,
                        include_deprecated: embeddings.include_deprecated
                      }
                    }
                  : {})
              },
              null,
              2
            )}\n`
          );
          return;
        }

        process.stdout.write(`Cache key: ${runtime.cacheKey}\n`);
        process.stdout.write(
          `Wrote retrieval cache: ${path.relative(runtime.projectRoot, retrieval.cachePath).replaceAll('\\', '/')}\n`
        );
        if (contextIndex) {
          process.stdout.write(
            `Wrote context index cache: ${path
              .relative(runtime.projectRoot, contextIndex.cachePath)
              .replaceAll('\\', '/')}\n`
          );
        }
        if (embeddings) {
          process.stdout.write(
            `Wrote semsearch cache: ${path
              .relative(runtime.projectRoot, embeddings.cachePath)
              .replaceAll('\\', '/')} (dims=${embeddings.dims})\n`
          );
        }
      }
    );

  cacheCmd
    .command('status')
    .description('Show cache status for the current store fingerprint')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--include-deprecated', 'Inspect cache status for include-deprecated mode')
    .option('--dims <n>', 'Embedding dimensions for semsearch cache status', '512')
    .option('--json', 'Output as JSON')
    .action(
      async (options: {
        root?: string;
        includeDeprecated?: boolean;
        dims: string;
        json?: boolean;
      }) => {
        const layout = await resolveProjectLayout();
        const storeRoot = resolveStoreRoot(layout, options.root);
        const runtime = await loadContextRuntimeWithLayout(layout, storeRoot);
        const includeDeprecated = options.includeDeprecated ?? false;
        const dims = parsePositiveIntOrThrow(options.dims, '--dims');
        const retrieval = await getRetrievalCorpusCacheStatus({
          key: runtime.cacheKey,
          includeDeprecated,
          projectRoot: runtime.projectRoot
        });
        const contextIndex = await getContextIndexCacheStatus({
          key: runtime.cacheKey,
          includeDeprecated,
          projectRoot: runtime.projectRoot
        });
        const semsearch = await getSemsearchEmbeddingCacheStatus({
          key: runtime.cacheKey,
          dims,
          includeDeprecated,
          projectRoot: runtime.projectRoot
        });
        if (options.json) {
          process.stdout.write(
            `${JSON.stringify(
              {
                key: runtime.cacheKey,
                retrieval,
                context_index: contextIndex,
                semsearch
              },
              null,
              2
            )}\n`
          );
          return;
        }

        process.stdout.write(`Cache key: ${runtime.cacheKey}\n`);
        process.stdout.write(`Retrieval: ${retrieval.exists ? 'HIT' : 'MISS'} (${retrieval.cache_path})\n`);
        process.stdout.write(
          `ContextIndex: ${contextIndex.exists ? 'HIT' : 'MISS'} (${contextIndex.cache_path})\n`
        );
        process.stdout.write(
          `Semsearch(dims=${dims}): ${semsearch.exists ? 'HIT' : 'MISS'} (${semsearch.cache_path})\n`
        );
      }
    );

  cacheCmd
    .command('clear')
    .description('Clear all context cache artifacts for the current store fingerprint')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--json', 'Output as JSON')
    .action(async (options: { root?: string; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const storeRoot = resolveStoreRoot(layout, options.root);
      const runtime = await loadContextRuntimeWithLayout(layout, storeRoot);
      const removed = await clearContextCachesForKey({
        key: runtime.cacheKey,
        projectRoot: runtime.projectRoot
      });
      if (options.json) {
        process.stdout.write(`${JSON.stringify({ key: runtime.cacheKey, removed }, null, 2)}\n`);
        return;
      }
      process.stdout.write(`Cache key: ${runtime.cacheKey}\n`);
      if (removed.length === 0) {
        process.stdout.write('No cache artifacts removed.\n');
        return;
      }
      for (const item of removed) {
        process.stdout.write(`Removed ${item}\n`);
      }
    });

  cacheCmd
    .command('gc')
    .description('Garbage-collect stale context cache artifacts')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--keep-days <n>', 'Keep artifacts newer than this many days', '14')
    .option('--json', 'Output as JSON')
    .action(async (options: { root?: string; keepDays: string; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const storeRoot = resolveStoreRoot(layout, options.root);
      const runtime = await loadContextRuntimeWithLayout(layout, storeRoot);
      const keepDays = parsePositiveIntOrThrow(options.keepDays, '--keep-days');
      const result = await gcContextCaches({
        key: runtime.cacheKey,
        keepDays,
        projectRoot: runtime.projectRoot
      });
      if (options.json) {
        process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
        return;
      }
      process.stdout.write(
        `Cache key: ${result.key}, inspected=${result.inspected}, removed=${result.removed}, keep_days=${result.keep_days}\n`
      );
      if (result.removed_paths.length === 0) {
        process.stdout.write('No cache artifacts removed.\n');
        return;
      }
      for (const item of result.removed_paths) {
        process.stdout.write(`Removed ${item}\n`);
      }
    });
}
