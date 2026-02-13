import type { Command } from 'commander';
import path from 'node:path';
import process from 'node:process';
import { bm25Search } from '../../context-engine/bm25Search.js';
import { ContextStore } from '../../context-engine/contextStore.js';
import type { ContextCompiledIndexUnit } from '../../context-engine/indexRenderer.js';
import { tokenizeOrdered } from '../../shared/tokenization.js';
import {
  countSemanticSearchTokens,
  precomputeSemanticEmbeddings,
  semanticSearchContextIndexUnits,
  semanticSearchContextUnits
} from '../../context-engine/semanticSearch.js';
import type { RetrievalProfile } from '../../context-engine/retrievalProfileSchema.js';
import { materializeContextUnitsById } from '../../context-engine/contextMaterializer.js';
import { precomputeRetrievalCorpusCaches } from '../../context-engine/retrieval.js';
import {
  getOrCreateRetrievalCorpusCache,
  getRetrievalCorpusCacheStatus,
  loadRetrievalCorpusCache,
  loadSemsearchEmbeddingCache,
  warmSemsearchEmbeddingCache
} from '../../runtime/contextCache.js';
import {
  getContextIndexCacheStatus,
  loadContextIndexCache,
  warmContextIndexCache
} from '../../runtime/contextIndexCache.js';
import { resolveCachePolicy } from '../../runtime/cachePolicy.js';
import { resolveProjectLayout } from '../../runtime/projectLayout.js';
import { parseContextLoadMode, type ContextLoadMode } from '../loadMode.js';
import {
  computeContextCacheFingerprintKey,
  loadContextIndexEntriesOrThrow,
  loadContextRuntimeWithLayout,
  parsePositiveIntOrThrow,
  requireRetrievalProfile,
  resolveStoreRoot,
  summarize,
  toParsedUnitFromCompiledIndex,
  wasFlagProvided
} from './common.js';

type SemsearchRankResult = {
  id: string;
  score: number;
  summary: string;
  meta: {
    type: string;
    scope_level: string;
    validity_state: string;
    file: string;
  };
  diagnostics?: {
    query_token_count: number;
    dims: number;
    raw_score: number;
    rank: number;
  };
};

function selectSemsearchCandidateIds(
  query: string,
  corpus: {
    token_df: ReadonlyMap<string, number>;
    token_postings: ReadonlyMap<string, string[]>;
  },
  corpusDocs: number,
  stopwordDfRatio = 0.5
): {
  candidateIds: Set<string>;
  keptTerms: string[];
  droppedStopwords: string[];
} {
  const queryTerms = [...new Set(tokenizeOrdered(query))];
  if (queryTerms.length === 0) {
    return { candidateIds: new Set<string>(), keptTerms: [], droppedStopwords: [] };
  }

  const droppedStopwords: string[] = [];
  let keptTerms = queryTerms.slice();
  if (queryTerms.length > 1 && corpusDocs > 0) {
    keptTerms = [];
    for (const term of queryTerms) {
      const df = corpus.token_df.get(term) ?? 0;
      const ratio = df / corpusDocs;
      if (ratio > stopwordDfRatio) {
        droppedStopwords.push(term);
      } else {
        keptTerms.push(term);
      }
    }
    if (keptTerms.length === 0) {
      keptTerms = queryTerms.slice();
      droppedStopwords.length = 0;
    }
  }

  const candidateIds = new Set<string>();
  for (const term of keptTerms) {
    const postings = corpus.token_postings.get(term) ?? [];
    for (const id of postings) candidateIds.add(id);
  }
  return { candidateIds, keptTerms, droppedStopwords };
}

export function registerContextSearchCommands(cmd: Command): void {
  cmd
    .command('search')
    .description('Search context units (contains or bm25)')
    .argument('<query>', 'Search query')
    .option('--mode <mode>', 'Search mode: contains|bm25', 'contains')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--load-mode <mode>', 'Context load mode: full|index|auto', 'auto')
    .option('--limit <n>', 'Maximum results', '10')
    .option('--include-deprecated', 'Include deprecated context units')
    .option('--diagnostics', 'Include ranked search diagnostics')
    .option('--no-cache', 'Disable persistent cache lookup for this run')
    .option(
      '--cache-policy <policy>',
      'Cache policy: read-write|read-only (default: CAD_CACHE_POLICY or read-write)'
    )
    .option('--json', 'Output as JSON')
    .action(
      async (
        query: string,
        options: {
          root?: string;
          mode: string;
          loadMode: string;
          limit: string;
          includeDeprecated?: boolean;
          diagnostics?: boolean;
          cache?: boolean;
          cachePolicy?: string;
          json?: boolean;
        }
      ) => {
        const layout = await resolveProjectLayout();
        const storeRoot = resolveStoreRoot(layout, options.root);
        const mode = options.mode.trim().toLowerCase();
        if (mode !== 'contains' && mode !== 'bm25') {
          throw new Error(`Invalid --mode ${options.mode}; expected contains|bm25`);
        }
        const includeDeprecated = options.includeDeprecated ?? false;
        const limit = parsePositiveIntOrThrow(options.limit, '--limit');
        const cacheEnabled = options.cache !== false;
        const cachePolicy = resolveCachePolicy(options.cachePolicy);
        const requestedLoadMode = parseContextLoadMode(options.loadMode);

        if (mode === 'contains') {
          const store = new ContextStore({ rootDir: storeRoot });
          const matched = await store.search(query);
          const eligible = includeDeprecated
            ? matched
            : matched.filter((unit) => unit.validity.state !== 'deprecated');
          const results = eligible
            .slice()
            .sort((a, b) => a.id.localeCompare(b.id))
            .slice(0, limit)
            .map((unit) => ({
              id: unit.id,
              score: 0,
              summary: summarize(unit.statement, 140),
              meta: {
                type: unit.type,
                scope_level: unit.scope.level,
                validity_state: unit.validity.state,
                file: unit.__meta.file
              }
            }));

          if (options.json) {
            process.stdout.write(
              `${JSON.stringify(
                {
                  query,
                  mode,
                  limit,
                  load_mode: 'full',
                  include_deprecated: includeDeprecated,
                  results
                },
                null,
                2
              )}\n`
            );
            return;
          }

          for (const r of results) {
            process.stdout.write(
              `${r.id}\t${r.meta.type}\t${r.meta.scope_level}\t${r.meta.validity_state}\t${r.meta.file}\n`
            );
          }
          return;
        }

        // mode === 'bm25'
        const fingerprinted = await computeContextCacheFingerprintKey(layout, storeRoot);
        const key = fingerprinted.key;

        let effectiveLoadMode: Exclude<ContextLoadMode, 'auto'>;
        let autoTip = false;
        if (requestedLoadMode === 'index') {
          if (!cacheEnabled) {
            throw new Error(
              'Index load mode requires retrieval cache usage. Remove --no-cache or use --load-mode full.'
            );
          }
          effectiveLoadMode = 'index';
        } else if (requestedLoadMode === 'full') {
          effectiveLoadMode = 'full';
        } else {
          if (!cacheEnabled) {
            effectiveLoadMode = 'full';
          } else {
            const [retrievalStatus, indexStatus] = await Promise.all([
              getRetrievalCorpusCacheStatus({ key, includeDeprecated, projectRoot: layout.projectRoot }),
              getContextIndexCacheStatus({ key, includeDeprecated, projectRoot: layout.projectRoot })
            ]);
            if (retrievalStatus.exists && indexStatus.exists) {
              effectiveLoadMode = 'index';
            } else {
              effectiveLoadMode = 'full';
              autoTip = cachePolicy === 'read-only';
            }
          }
        }

        let indexUnitsById: Map<string, ContextCompiledIndexUnit> | undefined;
        let retrievalCorpus:
          | {
              cache_hit: boolean;
              caches: ReturnType<typeof precomputeRetrievalCorpusCaches>;
            }
          | undefined;
        let unitMetaById:
          | Map<
              string,
              {
                type: string;
                scope_level: string;
                validity_state: string;
                file: string;
                statement: string;
              }
            >
          | undefined;

        if (effectiveLoadMode === 'index') {
          const [indexLoaded, retrievalLoaded] = await Promise.all([
            loadContextIndexCache({
              key,
              includeDeprecated,
              projectRoot: layout.projectRoot
            }),
            loadRetrievalCorpusCache({
              key,
              includeDeprecated,
              projectRoot: layout.projectRoot
            })
          ]);
          if (!indexLoaded.cacheHit) {
            throw new Error(
              `Context index cache miss for key ${key}. Rebuild with "cad ctx cache warm --index".`
            );
          }
          if (retrievalLoaded.cacheHit) {
            retrievalCorpus = { cache_hit: true, caches: retrievalLoaded.caches };
          } else if (cachePolicy === 'read-write') {
            const pseudoUnits = indexLoaded.units.map((unit) => toParsedUnitFromCompiledIndex(unit));
            const created = await getOrCreateRetrievalCorpusCache({
              units: pseudoUnits,
              key,
              includeDeprecated,
              projectRoot: layout.projectRoot,
              cachePolicy
            });
            retrievalCorpus = { cache_hit: created.cacheHit, caches: created.caches };
          } else {
            throw new Error(`Retrieval cache miss for key ${key}. Rebuild with "cad ctx cache warm --index".`);
          }
          indexUnitsById = new Map(indexLoaded.units.map((entry) => [entry.id, entry]));
        } else {
          const runtime = await loadContextRuntimeWithLayout(layout, storeRoot, { cachePolicy });
          const units = includeDeprecated
            ? runtime.units
            : runtime.units.filter((unit) => unit.validity.state !== 'deprecated');
          unitMetaById = new Map(
            units.map((unit) => [
              unit.id,
              {
                type: unit.type,
                scope_level: unit.scope.level,
                validity_state: unit.validity.state,
                file: unit.__meta.file,
                statement: unit.statement
              }
            ])
          );
          if (cacheEnabled) {
            const loaded = await loadRetrievalCorpusCache({
              key,
              includeDeprecated,
              projectRoot: layout.projectRoot
            });
            if (loaded.cacheHit) {
              retrievalCorpus = { cache_hit: true, caches: loaded.caches };
            } else if (cachePolicy === 'read-write') {
              const created = await getOrCreateRetrievalCorpusCache({
                units,
                key,
                includeDeprecated,
                projectRoot: layout.projectRoot,
                cachePolicy
              });
              retrievalCorpus = { cache_hit: created.cacheHit, caches: created.caches };
            }
          }
          if (!retrievalCorpus) {
            const computed = precomputeRetrievalCorpusCaches(units, { includeDeprecated });
            retrievalCorpus = { cache_hit: false, caches: computed };
          }
          if (cacheEnabled && cachePolicy === 'read-write') {
            const indexStatus = await getContextIndexCacheStatus({
              key,
              includeDeprecated,
              projectRoot: layout.projectRoot
            });
            if (!indexStatus.exists) {
              try {
                await warmContextIndexCache({
                  units: runtime.units,
                  fingerprints: runtime.fingerprints,
                  includeDeprecated,
                  projectRoot: layout.projectRoot,
                  contextRoot: storeRoot,
                  cachePolicy
                });
              } catch {
                // Non-fatal: search command can continue with full mode.
              }
            }
          }
        }

        if (!retrievalCorpus) {
          throw new Error('Unable to load retrieval corpus caches for bm25 search');
        }

        const ranked = bm25Search(
          {
            haystackById: retrievalCorpus.caches.haystackCache,
            tokenDf: retrievalCorpus.caches.token_df,
            tokenPostings: retrievalCorpus.caches.index.token_postings,
            docLenById: retrievalCorpus.caches.doc_len_by_id
          },
          query,
          {
            limit,
            diagnostics: options.diagnostics ?? false
          }
        );

        const results = ranked.results.map((entry) => {
          const indexEntry = indexUnitsById?.get(entry.id);
          if (indexEntry) {
            const absoluteFile = path.isAbsolute(indexEntry.meta.file)
              ? indexEntry.meta.file
              : path.resolve(layout.projectRoot, indexEntry.meta.file);
            return {
              id: entry.id,
              score: entry.score,
              summary: summarize(indexEntry.statement, 140),
              meta: {
                type: indexEntry.type,
                scope_level: indexEntry.scope.level,
                validity_state: indexEntry.validity.state,
                file: absoluteFile,
                docIndex: indexEntry.meta.docIndex
              },
              ...(entry.diagnostics ? { diagnostics: entry.diagnostics } : {})
            };
          }
          const meta = unitMetaById?.get(entry.id);
          return {
            id: entry.id,
            score: entry.score,
            summary: meta ? summarize(meta.statement, 140) : '',
            meta: {
              type: meta?.type ?? 'unknown',
              scope_level: meta?.scope_level ?? 'unknown',
              validity_state: meta?.validity_state ?? 'unknown',
              file: meta?.file ?? ''
            },
            ...(entry.diagnostics ? { diagnostics: entry.diagnostics } : {})
          };
        });

        if (autoTip) {
          const hint =
            'Tip: run "cad ctx cache warm --index --embeddings" for faster index-mode retrieval.\n';
          process.stderr.write(hint);
        }

        if (options.json) {
          process.stdout.write(
            `${JSON.stringify(
              {
                query,
                mode,
                limit,
                load_mode: effectiveLoadMode,
                include_deprecated: includeDeprecated,
                cache: {
                  key,
                  enabled: cacheEnabled,
                  retrieval_cache_hit: retrievalCorpus.cache_hit
                },
                ...(ranked.diagnostics ? { diagnostics: ranked.diagnostics } : {}),
                results
              },
              null,
              2
            )}\n`
          );
          return;
        }

        if (options.diagnostics && ranked.diagnostics) {
          const dropped = ranked.diagnostics.dropped_stopwords.join(', ') || 'none';
          process.stdout.write(
            `Diagnostics: candidates=${ranked.diagnostics.candidate_count}, dropped_stopwords=${dropped}\n`
          );
        }
        for (const r of results) {
          const scoreText = Number.isFinite(r.score) ? r.score.toFixed(6) : String(r.score);
          process.stdout.write(
            `${scoreText}\t${r.id}\t${r.meta.type}\t${r.meta.scope_level}\t${r.meta.validity_state}\t${r.meta.file}\n`
          );
          if (options.diagnostics && r.diagnostics?.term_contributions) {
            const parts = Object.entries(r.diagnostics.term_contributions)
              .map(([term, value]) => `${term}:${Number(value).toFixed(4)}`)
              .join(', ');
            if (parts.length > 0) {
              process.stdout.write(`\tterms\t${parts}\n`);
            }
          }
        }
      }
    );

  cmd
    .command('semsearch')
    .description('Search context units (hashed embeddings; vector similarity)')
    .argument('<query>', 'Search query')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--load-mode <mode>', 'Context load mode: full|index|auto', 'auto')
    .option('--limit <n>', 'Maximum results', '10')
    .option('--dims <n>', 'Embedding dimensions (hashed)', '512')
    .option('--profile <name>', 'Named retrieval profile for semsearch')
    .option(
      '--profile-file <path>',
      'Retrieval profile file path (default: docs/eval/profiles/retrieval-profiles.yml)'
    )
    .option('--include-deprecated', 'Include deprecated context units')
    .option('--diagnostics', 'Include semantic search diagnostics')
    .option(
      '--materialize',
      'Materialize full context units for index-mode results (default: rank-only index metadata)'
    )
    .option('--no-cache', 'Disable persistent cache lookup for this run')
    .option(
      '--cache-policy <policy>',
      'Cache policy: read-write|read-only (default: CAD_CACHE_POLICY or read-write)'
    )
    .option('--json', 'Output as JSON')
    .action(
      async (
        query: string,
        options: {
          root?: string;
          loadMode: string;
          limit: string;
          dims: string;
          profile?: string;
          profileFile?: string;
          includeDeprecated?: boolean;
          diagnostics?: boolean;
          materialize?: boolean;
          cache?: boolean;
          cachePolicy?: string;
          json?: boolean;
        }
      ) => {
        const layout = await resolveProjectLayout();
        const storeRoot = resolveStoreRoot(layout, options.root);
        const requestedLoadMode = parseContextLoadMode(options.loadMode);
        let profile: RetrievalProfile | undefined;
        if (options.profile) {
          profile = await requireRetrievalProfile(layout, options.profile, options.profileFile);
          if (!profile.semsearch) {
            throw new Error(`Profile ${profile.name} does not define semsearch settings`);
          }
        }

        let limit = parsePositiveIntOrThrow(options.limit, '--limit');
        let dims = parsePositiveIntOrThrow(options.dims, '--dims');
        if (profile?.semsearch?.limit !== undefined && !wasFlagProvided('--limit')) {
          limit = profile.semsearch.limit;
        }
        if (profile?.semsearch?.dims !== undefined && !wasFlagProvided('--dims')) {
          dims = profile.semsearch.dims;
        }
        const includeDeprecated =
          options.includeDeprecated ?? profile?.semsearch?.include_deprecated ?? false;
        const materializeIndexResults = options.materialize ?? false;
        const cacheEnabled = options.cache !== false;
        const cachePolicy = resolveCachePolicy(options.cachePolicy);

        let effectiveLoadMode: Exclude<ContextLoadMode, 'auto'>;
        let autoTip = false;
        if (requestedLoadMode === 'index') {
          effectiveLoadMode = 'index';
        } else if (requestedLoadMode === 'full') {
          effectiveLoadMode = 'full';
        } else {
          if (!cacheEnabled) {
            effectiveLoadMode = 'full';
          } else {
            const fingerprinted = await computeContextCacheFingerprintKey(layout, storeRoot);
            const status = await getContextIndexCacheStatus({
              key: fingerprinted.key,
              includeDeprecated,
              projectRoot: layout.projectRoot
            });
            if (status.exists) {
              effectiveLoadMode = 'index';
            } else {
              effectiveLoadMode = 'full';
              autoTip = cachePolicy === 'read-only';
            }
          }
        }
        if (effectiveLoadMode === 'index' && !cacheEnabled) {
          throw new Error('Index load mode requires cache usage. Remove --no-cache or use --load-mode full.');
        }

        let embeddingCache: ReturnType<typeof precomputeSemanticEmbeddings> | undefined;
        let embeddingCacheHit: boolean | undefined;
        let cacheKey: string | undefined;
        let results:
          | ReturnType<typeof semanticSearchContextUnits>
          | SemsearchRankResult[];
        let narrowedCandidateCount: number | undefined;
        let droppedStopwords: string[] = [];

        if (effectiveLoadMode === 'index') {
          const indexRuntime = await loadContextIndexEntriesOrThrow({
            layout,
            contextRoot: storeRoot,
            includeDeprecated
          });
          cacheKey = indexRuntime.key;
          const pseudoUnits = indexRuntime.units.map((unit) => toParsedUnitFromCompiledIndex(unit));
          let narrowedUnits = indexRuntime.units;
          if (cacheEnabled) {
            let retrievalLoaded = await loadRetrievalCorpusCache({
              key: indexRuntime.key,
              includeDeprecated,
              projectRoot: layout.projectRoot
            });
            if (!retrievalLoaded.cacheHit && cachePolicy === 'read-write') {
              const created = await getOrCreateRetrievalCorpusCache({
                units: pseudoUnits,
                key: indexRuntime.key,
                includeDeprecated,
                projectRoot: layout.projectRoot,
                cachePolicy
              });
              retrievalLoaded = {
                cacheHit: true,
                cachePath: created.cachePath,
                caches: created.caches,
                generated_at: new Date().toISOString(),
                units_count: pseudoUnits.length
              };
            }
            if (retrievalLoaded.cacheHit) {
              const selected = selectSemsearchCandidateIds(
                query,
                {
                  token_df: retrievalLoaded.caches.token_df,
                  token_postings: retrievalLoaded.caches.index.token_postings
                },
                retrievalLoaded.caches.haystackCache.size
              );
              droppedStopwords = selected.droppedStopwords;
              if (selected.candidateIds.size > 0 && selected.candidateIds.size < indexRuntime.units.length) {
                narrowedUnits = indexRuntime.units.filter((entry) => selected.candidateIds.has(entry.id));
                narrowedCandidateCount = narrowedUnits.length;
              }
            }
          }
          if (cacheEnabled) {
            const loaded = await loadSemsearchEmbeddingCache({
              key: indexRuntime.key,
              dims,
              includeDeprecated,
              projectRoot: layout.projectRoot
            });
            if (loaded.cacheHit) {
              embeddingCache = loaded.cache;
              embeddingCacheHit = true;
            }
          }
          if (!embeddingCache && cacheEnabled) {
            if (cachePolicy === 'read-write') {
              try {
                await warmSemsearchEmbeddingCache({
                  units: pseudoUnits,
                  fingerprints: indexRuntime.fingerprints,
                  dims,
                  includeDeprecated,
                  projectRoot: layout.projectRoot,
                  cachePolicy
                });
                const warmed = await loadSemsearchEmbeddingCache({
                  key: indexRuntime.key,
                  dims,
                  includeDeprecated,
                  projectRoot: layout.projectRoot
                });
                if (warmed.cacheHit) {
                  embeddingCache = warmed.cache;
                  embeddingCacheHit = false;
                }
              } catch {
                // Non-fatal: fall back to in-memory embedding computation below.
              }
            }
            if (!embeddingCache) {
              embeddingCache = precomputeSemanticEmbeddings(pseudoUnits, dims);
              embeddingCacheHit = false;
            }
          }

          const ranked = semanticSearchContextIndexUnits(narrowedUnits, query, {
            limit,
            dims,
            includeDeprecated,
            diagnostics: options.diagnostics ?? false,
            ...(embeddingCache ? { embeddingCache } : {})
          });
          if (!materializeIndexResults) {
            const entryById = new Map(indexRuntime.units.map((entry) => [entry.id, entry]));
            results = ranked.map((entry) => {
              const unit = entryById.get(entry.id);
              if (!unit) {
                throw new Error(`Context index entry not found for semsearch result ${entry.id}`);
              }
              return {
                id: entry.id,
                score: entry.score,
                summary: entry.summary,
                meta: {
                  type: unit.type,
                  scope_level: unit.scope.level,
                  validity_state: unit.validity.state,
                  file: unit.meta.file
                },
                ...(entry.diagnostics ? { diagnostics: entry.diagnostics } : {})
              };
            });
          } else {
            const indexEntriesById = new Map(indexRuntime.units.map((entry) => [entry.id, entry]));
            const materialized = await materializeContextUnitsById({
              projectRoot: layout.projectRoot,
              contextRoot: storeRoot,
              indexEntriesById,
              ids: ranked.map((entry) => entry.id)
            });
            results = ranked.map((entry) => {
              const unit = materialized.get(entry.id);
              if (!unit) {
                throw new Error(
                  `Context unit not found while materializing semsearch result ${entry.id}`
                );
              }
              return {
                unit,
                score: entry.score,
                summary: entry.summary,
                ...(entry.diagnostics ? { diagnostics: entry.diagnostics } : {})
              };
            });
          }
        } else {
          const runtime = await loadContextRuntimeWithLayout(layout, storeRoot, { cachePolicy });
          const units = runtime.units;
          cacheKey = runtime.cacheKey;
          if (cacheEnabled) {
            const loaded = await loadSemsearchEmbeddingCache({
              key: runtime.cacheKey,
              dims,
              includeDeprecated,
              projectRoot: runtime.projectRoot
            });
            if (loaded.cacheHit) {
              embeddingCache = loaded.cache;
              embeddingCacheHit = true;
            }
          }
          if (!embeddingCache && cacheEnabled) {
            if (cachePolicy === 'read-write') {
              try {
                await warmSemsearchEmbeddingCache({
                  units,
                  fingerprints: runtime.fingerprints,
                  dims,
                  includeDeprecated,
                  projectRoot: runtime.projectRoot,
                  cachePolicy
                });
                const warmed = await loadSemsearchEmbeddingCache({
                  key: runtime.cacheKey,
                  dims,
                  includeDeprecated,
                  projectRoot: runtime.projectRoot
                });
                if (warmed.cacheHit) {
                  embeddingCache = warmed.cache;
                  embeddingCacheHit = false;
                }
              } catch {
                // Non-fatal: fall back to in-memory embedding computation below.
              }
            }
            if (!embeddingCache) {
              const eligibleUnits = includeDeprecated
                ? units
                : units.filter((unit) => unit.validity.state !== 'deprecated');
              embeddingCache = precomputeSemanticEmbeddings(eligibleUnits, dims);
              embeddingCacheHit = false;
            }
          }

          results = semanticSearchContextUnits(units, query, {
            limit,
            dims,
            includeDeprecated,
            diagnostics: options.diagnostics ?? false,
            ...(embeddingCache ? { embeddingCache } : {})
          });

          if (cacheEnabled && cachePolicy === 'read-write') {
            const indexStatus = await getContextIndexCacheStatus({
              key: runtime.cacheKey,
              includeDeprecated,
              projectRoot: runtime.projectRoot
            });
            if (!indexStatus.exists) {
              try {
                await warmContextIndexCache({
                  units,
                  fingerprints: runtime.fingerprints,
                  includeDeprecated,
                  projectRoot: runtime.projectRoot,
                  contextRoot: storeRoot,
                  cachePolicy
                });
              } catch {
                // Non-fatal: semsearch can continue in full mode.
              }
            }
          }
        }

        if (autoTip) {
          const hint =
            'Tip: run "cad ctx cache warm --index --embeddings" for faster index-mode retrieval.\n';
          process.stderr.write(hint);
        }

        if (options.json) {
          if (options.diagnostics) {
            process.stdout.write(
              `${JSON.stringify(
                {
                  query,
                  query_token_count: countSemanticSearchTokens(query),
                  dims,
                  limit,
                  ...(effectiveLoadMode === 'index' ? { materialized: materializeIndexResults } : {}),
                  ...(narrowedCandidateCount !== undefined
                    ? {
                        candidate_count: narrowedCandidateCount,
                        dropped_stopwords: droppedStopwords
                      }
                    : {}),
                  ...(cacheKey
                    ? {
                        cache: {
                          key: cacheKey,
                          enabled: cacheEnabled,
                          embedding_cache_hit: embeddingCacheHit ?? null
                        }
                      }
                    : {}),
                  ...(profile ? { profile: profile.name } : {}),
                  load_mode: effectiveLoadMode,
                  results
                },
                null,
                2
              )}\n`
            );
            return;
          }
          process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);
          return;
        }
        if (options.diagnostics) {
          process.stdout.write(
            `Diagnostics: query_tokens=${countSemanticSearchTokens(query)}, dims=${dims}, load_mode=${effectiveLoadMode}${
              cacheKey
                ? `, cache=${cacheEnabled ? (embeddingCacheHit ? 'embedding-hit' : 'embedding-miss') : 'disabled'}`
                : ''
            }${
              narrowedCandidateCount !== undefined
                ? `, candidates=${narrowedCandidateCount}, dropped_stopwords=${droppedStopwords.join(', ') || 'none'}`
                : ''
            }\n`
          );
        }
        const hasMaterializedUnits =
          results.length > 0 && Object.prototype.hasOwnProperty.call(results[0] ?? {}, 'unit');
        if (hasMaterializedUnits) {
          for (const r of results as ReturnType<typeof semanticSearchContextUnits>) {
            const diagnosticSuffix =
              options.diagnostics && r.diagnostics
                ? `\tq_tokens=${r.diagnostics.query_token_count}\tdims=${r.diagnostics.dims}\traw=${r.diagnostics.raw_score.toFixed(6)}`
                : '';
            process.stdout.write(
              `${r.unit.id}\t${r.score.toFixed(3)}\t${r.unit.type}\t${r.unit.scope.level}\t${r.unit.validity.state}\t${r.summary}${diagnosticSuffix}\n`
            );
          }
        } else {
          for (const r of results as SemsearchRankResult[]) {
            const diagnosticSuffix =
              options.diagnostics && r.diagnostics
                ? `\tq_tokens=${r.diagnostics.query_token_count}\tdims=${r.diagnostics.dims}\traw=${r.diagnostics.raw_score.toFixed(6)}`
                : '';
            process.stdout.write(
              `${r.id}\t${r.score.toFixed(3)}\t${r.meta.type}\t${r.meta.scope_level}\t${r.meta.validity_state}\t${r.meta.file}\t${r.summary}${diagnosticSuffix}\n`
            );
          }
        }
      }
    );
}
