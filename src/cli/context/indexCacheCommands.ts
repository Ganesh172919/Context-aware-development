import type { Command } from 'commander';
import path from 'node:path';
import process from 'node:process';
import {
  toAcceptanceFeedbackEvents,
  toAcceptanceModelUnits
} from '../../cognition/kernel.js';
import {
  computeFeedbackFileFingerprint,
  getAcceptanceModelCacheStatus,
  resolveAcceptanceModelCacheKey,
  warmAcceptanceModelCache
} from '../../runtime/acceptanceModelCache.js';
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
import { resolveCachePolicy } from '../../runtime/cachePolicy.js';
import { readRetrievalFeedbackEvents } from '../../runtime/feedbackStore.js';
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
    .option('--acceptance-model', 'Also warm acceptance model cache for adaptive-v2 priors')
    .option('--all', 'Warm retrieval, context index, semsearch embeddings, and acceptance model caches')
    .option(
      '--feedback-file <path>',
      'Feedback JSONL path for acceptance model cache (default: .cad/feedback/events.jsonl)'
    )
    .option(
      '--feedback-min-events <n>',
      'Minimum feedback events required before warming acceptance model cache',
      '10'
    )
    .option(
      '--cache-policy <policy>',
      'Cache policy: read-write|read-only (default: CAD_CACHE_POLICY or read-write)'
    )
    .option('--dims <n>', 'Embedding dimensions for semsearch cache', '512')
    .option('--json', 'Output as JSON')
    .action(
      async (options: {
        root?: string;
        includeDeprecated?: boolean;
        index?: boolean;
        embeddings?: boolean;
        acceptanceModel?: boolean;
        all?: boolean;
        feedbackFile?: string;
        feedbackMinEvents: string;
        cachePolicy?: string;
        dims: string;
        json?: boolean;
      }) => {
        const layout = await resolveProjectLayout();
        const storeRoot = resolveStoreRoot(layout, options.root);
        const runtime = await loadContextRuntimeWithLayout(layout, storeRoot);
        const includeDeprecated = options.includeDeprecated ?? false;
        const dims = parsePositiveIntOrThrow(options.dims, '--dims');
        const feedbackMinEvents = parsePositiveIntOrThrow(
          options.feedbackMinEvents,
          '--feedback-min-events'
        );
        const cachePolicy = resolveCachePolicy(options.cachePolicy);
        const warmIndex = options.all === true || options.index === true;
        const warmEmbeddings = options.all === true || options.embeddings === true;
        const warmAcceptanceModel = options.all === true || options.acceptanceModel === true;

        if (options.all && cachePolicy === 'read-only') {
          const retrievalStatus = await getRetrievalCorpusCacheStatus({
            key: runtime.cacheKey,
            includeDeprecated,
            projectRoot: runtime.projectRoot
          });
          const contextIndexStatus = await getContextIndexCacheStatus({
            key: runtime.cacheKey,
            includeDeprecated,
            projectRoot: runtime.projectRoot
          });
          const semsearchStatus = await getSemsearchEmbeddingCacheStatus({
            key: runtime.cacheKey,
            dims,
            includeDeprecated,
            projectRoot: runtime.projectRoot
          });
          let acceptanceModel:
            | {
                key: string;
                cache_path: string;
                feedback_events: number;
              }
            | {
                skipped_reason: string;
              }
            | undefined;
          if (warmAcceptanceModel) {
            const feedbackEvents = await readRetrievalFeedbackEvents({
              projectRoot: runtime.projectRoot,
              ...(options.feedbackFile ? { filePath: options.feedbackFile } : {})
            }).catch(() => []);
            if (feedbackEvents.length < feedbackMinEvents) {
              acceptanceModel = {
                skipped_reason: `insufficient_feedback_events:${feedbackEvents.length}<${feedbackMinEvents}`
              };
            } else {
              const feedbackFingerprint = await computeFeedbackFileFingerprint({
                projectRoot: runtime.projectRoot,
                ...(options.feedbackFile ? { filePath: options.feedbackFile } : {})
              });
              const modelKey = resolveAcceptanceModelCacheKey({
                store_fingerprint_key: runtime.cacheKey,
                feedback_fingerprint: feedbackFingerprint,
                feedback_min_events: feedbackMinEvents
              });
              const modelStatus = await getAcceptanceModelCacheStatus({
                key: modelKey,
                projectRoot: runtime.projectRoot
              });
              acceptanceModel = {
                key: modelKey,
                cache_path: modelStatus.cache_path,
                feedback_events: feedbackEvents.length
              };
            }
          }
          if (options.json) {
            process.stdout.write(
              `${JSON.stringify(
                {
                  key: runtime.cacheKey,
                  cache_policy: cachePolicy,
                  would_write: {
                    retrieval: retrievalStatus.cache_path,
                    context_index: contextIndexStatus.cache_path,
                    semsearch: semsearchStatus.cache_path,
                    ...(acceptanceModel ? { acceptance_model: acceptanceModel } : {})
                  }
                },
                null,
                2
              )}\n`
            );
            return;
          }
          process.stdout.write(`Cache key: ${runtime.cacheKey}\n`);
          process.stdout.write(
            `Cache policy is read-only; would write retrieval cache: ${retrievalStatus.cache_path}\n`
          );
          process.stdout.write(
            `Cache policy is read-only; would write context index cache: ${contextIndexStatus.cache_path}\n`
          );
          process.stdout.write(
            `Cache policy is read-only; would write semsearch cache: ${semsearchStatus.cache_path}\n`
          );
          if (acceptanceModel) {
            if ('skipped_reason' in acceptanceModel) {
              process.stdout.write(
                `Cache policy is read-only; acceptance model skipped (${acceptanceModel.skipped_reason})\n`
              );
            } else {
              process.stdout.write(
                `Cache policy is read-only; would write acceptance model cache: ${acceptanceModel.cache_path}\n`
              );
            }
          }
          return;
        }

        const retrieval = await warmRetrievalCorpusCache({
          units: runtime.units,
          fingerprints: runtime.fingerprints,
          includeDeprecated,
          projectRoot: runtime.projectRoot,
          cachePolicy
        });

        let contextIndex:
          | {
              key: string;
              cachePath: string;
              units_count: number;
              include_deprecated: boolean;
            }
          | undefined;
        if (warmIndex) {
          contextIndex = await warmContextIndexCache({
            units: runtime.units,
            fingerprints: runtime.fingerprints,
            includeDeprecated,
            projectRoot: runtime.projectRoot,
            contextRoot: storeRoot,
            cachePolicy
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
        if (warmEmbeddings) {
          embeddings = await warmSemsearchEmbeddingCache({
            units: runtime.units,
            fingerprints: runtime.fingerprints,
            dims,
            includeDeprecated,
            projectRoot: runtime.projectRoot,
            cachePolicy
          });
        }

        let acceptanceModel:
          | {
              key: string;
              cachePath: string;
              feedback_events: number;
            }
          | undefined;
        let acceptanceModelSkippedReason: string | undefined;
        if (warmAcceptanceModel) {
          const feedbackEvents = await readRetrievalFeedbackEvents({
            projectRoot: runtime.projectRoot,
            ...(options.feedbackFile ? { filePath: options.feedbackFile } : {})
          }).catch(() => []);
          if (feedbackEvents.length < feedbackMinEvents) {
            acceptanceModelSkippedReason = `insufficient_feedback_events:${feedbackEvents.length}<${feedbackMinEvents}`;
          } else {
            const feedbackFingerprint = await computeFeedbackFileFingerprint({
              projectRoot: runtime.projectRoot,
              ...(options.feedbackFile ? { filePath: options.feedbackFile } : {})
            });
            const modelKey = resolveAcceptanceModelCacheKey({
              store_fingerprint_key: runtime.cacheKey,
              feedback_fingerprint: feedbackFingerprint,
              feedback_min_events: feedbackMinEvents
            });
            acceptanceModel = await warmAcceptanceModelCache({
              key: modelKey,
              events: toAcceptanceFeedbackEvents(feedbackEvents),
              units: toAcceptanceModelUnits(runtime.units),
              projectRoot: runtime.projectRoot,
              cachePolicy
            });
          }
        }

        if (options.json) {
          process.stdout.write(
            `${JSON.stringify(
              {
                key: runtime.cacheKey,
                cache_policy: cachePolicy,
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
                  : {}),
                ...(acceptanceModel
                  ? {
                      acceptance_model: {
                        key: acceptanceModel.key,
                        cache_path: path
                          .relative(runtime.projectRoot, acceptanceModel.cachePath)
                          .replaceAll('\\', '/'),
                        feedback_events: acceptanceModel.feedback_events
                      }
                    }
                  : {}),
                ...(acceptanceModelSkippedReason
                  ? { acceptance_model_skipped: acceptanceModelSkippedReason }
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
        if (acceptanceModel) {
          process.stdout.write(
            `Wrote acceptance model cache: ${path
              .relative(runtime.projectRoot, acceptanceModel.cachePath)
              .replaceAll('\\', '/')} (events=${acceptanceModel.feedback_events})\n`
          );
        } else if (acceptanceModelSkippedReason) {
          process.stdout.write(`Acceptance model cache skipped: ${acceptanceModelSkippedReason}\n`);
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
