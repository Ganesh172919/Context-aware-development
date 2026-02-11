/**
 * `cad ctx` — Context Store commands.
 *
 * Responsibilities:
 * - List/get/search/validate context units stored under `Context/`.
 * - Add/update/deprecate units from YAML “draft” files.
 * - Regenerate `Context/index.md` (generated index; checked by `cad check`).
 * - Build budgeted “context packages” for tasks/goals (`cad ctx package`).
 * - Provide deterministic semantic-ish search (`cad ctx semsearch`).
 *
 * Important constraints:
 * - Context unit files under `Context/units/` must remain YAML-only.
 * - `Context/seed_context.md` may contain a preamble only before the first `---`.
 *
 * References:
 * - Storage format: `docs/SCHEMA_REFERENCE.md`
 * - CLI reference: `docs/CLI_REFERENCE.md`
 */
import { Command } from 'commander';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { ContextStore } from '../context-engine/contextStore.js';
import { ContextUnitDraftSchema } from '../context-engine/contextUnitSchema.js';
import {
  renderContextIndexJson,
  renderContextIndexMarkdown
} from '../context-engine/indexRenderer.js';
import {
  buildContextPackage,
  DEFAULT_RETRIEVAL_DEFAULTS,
  type HybridV2Settings,
  type ContextPackageGoal,
  type RetrievalStrategy,
  type RetrievalWeights
} from '../context-engine/retrieval.js';
import {
  precomputeSemanticEmbeddings,
  semanticSearchContextUnits,
  countSemanticSearchTokens
} from '../context-engine/semanticSearch.js';
import { formatContextUnitAsYaml } from '../context-engine/serialize.js';
import {
  evaluateRetrievalSuite,
  type RetrievalEvalGoal,
  type RetrievalEvalMode
} from '../context-engine/evaluation.js';
import { RetrievalEvalSuiteSchema, type RetrievalEvalSuite } from '../context-engine/evalSchema.js';
import {
  RetrievalTuneObjectiveSchema,
  RetrievalProfilesDocumentSchema,
  findRetrievalProfile,
  profileWeightsToRetrievalWeights,
  type RetrievalProfile,
  type RetrievalProfilesDocument
} from '../context-engine/retrievalProfileSchema.js';
import { tuneRetrievalProfile } from '../context-engine/retrievalTuning.js';
import {
  applyContextSuggestion,
  dismissContextSuggestion,
  generateContextSuggestionBatch,
  listContextSuggestions
} from '../context-engine/contextSuggestion.js';
import { ContextSuggestionStatusSchema } from '../context-engine/contextSuggestionSchema.js';
import { renderContextDoctorMarkdown, runContextDoctor } from '../context-engine/contextDoctor.js';
import { ComponentStore } from '../component-registry/componentStore.js';
import { GoalStore } from '../goal-tracker/goalStore.js';
import {
  computeFeedbackAggregateMetrics,
  readRetrievalFeedbackEvents,
  recordRetrievalFeedback
} from '../runtime/feedbackStore.js';
import {
  clearContextCachesForKey,
  getOrCreateRetrievalCorpusCache,
  getRetrievalCorpusCacheStatus,
  getSemsearchEmbeddingCacheStatus,
  loadSemsearchEmbeddingCache,
  resolveContextCacheKey,
  warmRetrievalCorpusCache,
  warmSemsearchEmbeddingCache
} from '../runtime/contextCache.js';
import { loadStoreSnapshot, type StoreSnapshot } from '../runtime/storeCache.js';
import type { ParsedContextUnit } from '../context-engine/io.js';
import { readYamlDocumentFile } from '../shared/yamlFile.js';

function resolveStoreRoot(providedRoot?: string): string {
  return path.resolve(process.cwd(), providedRoot ?? 'Context');
}

function defaultProfileFilePath(provided?: string): string {
  return path.resolve(process.cwd(), provided ?? 'docs/eval/profiles/retrieval-profiles.yml');
}

function wasFlagProvided(flag: string): boolean {
  return process.argv.includes(flag);
}

function parsePositiveIntOrThrow(raw: string, flag: string): number {
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`Invalid ${flag} ${raw}; expected a positive integer`);
  }
  return value;
}

function parseFloatOrThrow(raw: string, flag: string): number {
  const value = Number.parseFloat(raw);
  if (!Number.isFinite(value)) {
    throw new Error(`Invalid ${flag} ${raw}; expected a finite number`);
  }
  return value;
}

function parseRetrievalStrategyOrThrow(raw: string): RetrievalStrategy {
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'legacy' || normalized === 'hybrid-v2' || normalized === 'adaptive-v1')
    return normalized;
  throw new Error(`Invalid --strategy ${raw}; expected legacy|hybrid-v2|adaptive-v1`);
}

function parseSuggestionStatusOrThrow(raw: string): 'open' | 'applied' | 'dismissed' {
  const parsed = ContextSuggestionStatusSchema.safeParse(raw.trim().toLowerCase());
  if (!parsed.success) {
    throw new Error(`Invalid --status ${raw}; expected open|applied|dismissed`);
  }
  return parsed.data;
}

async function loadEvalSuiteFromPath(suitePathLike: string): Promise<{
  suitePath: string;
  suite: RetrievalEvalSuite;
}> {
  const suitePath = path.resolve(process.cwd(), suitePathLike);
  const suiteRaw = await readYamlDocumentFile(suitePath);
  const parsedSuite = RetrievalEvalSuiteSchema.safeParse(suiteRaw);
  if (!parsedSuite.success) {
    throw new Error(parsedSuite.error.message);
  }
  return { suitePath, suite: parsedSuite.data };
}

async function loadRetrievalProfilesDocument(
  profileFile?: string
): Promise<RetrievalProfilesDocument> {
  const filePath = defaultProfileFilePath(profileFile);
  const raw = await readYamlDocumentFile(filePath);
  const parsed = RetrievalProfilesDocumentSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(
      `Invalid retrieval profile file ${path.relative(process.cwd(), filePath)}: ${parsed.error.message}`
    );
  }
  return parsed.data;
}

async function requireRetrievalProfile(
  name: string,
  profileFile?: string
): Promise<RetrievalProfile> {
  const document = await loadRetrievalProfilesDocument(profileFile);
  const profile = findRetrievalProfile(document, name);
  if (!profile) {
    throw new Error(`Retrieval profile not found: ${name}`);
  }
  return profile;
}

type ContextIndexMode = 'markdown' | 'json' | 'both';

function parseContextIndexMode(raw: string): ContextIndexMode {
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'markdown' || normalized === 'json' || normalized === 'both') {
    return normalized;
  }
  throw new Error(`Invalid --mode ${raw}; expected markdown|json|both`);
}

function isDefaultContextRoot(storeRoot: string): boolean {
  return path.resolve(storeRoot) === path.resolve(process.cwd(), 'Context');
}

type LoadedContextRuntime = {
  units: ParsedContextUnit[];
  snapshot?: StoreSnapshot;
  cacheKey?: string;
  projectRoot: string;
};

async function loadContextRuntime(storeRoot: string): Promise<LoadedContextRuntime> {
  const projectRoot = process.cwd();
  if (isDefaultContextRoot(storeRoot)) {
    try {
      const snapshotResult = await loadStoreSnapshot();
      const key = resolveContextCacheKey(snapshotResult.snapshot.fingerprints);
      return {
        units: snapshotResult.snapshot.payload.context_units,
        snapshot: snapshotResult.snapshot,
        cacheKey: key,
        projectRoot
      };
    } catch {
      // Fall back to direct context-store load.
    }
  }

  const store = new ContextStore({ rootDir: storeRoot });
  return {
    units: await store.list(),
    projectRoot
  };
}

async function writeIndex(
  storeRoot: string,
  options?: { mode?: ContextIndexMode }
): Promise<{ markdownPath?: string; jsonPath?: string }> {
  const mode = options?.mode ?? 'markdown';
  const store = new ContextStore({ rootDir: storeRoot });
  const units = await store.list();
  let markdownPath: string | undefined;
  let jsonPath: string | undefined;

  if (mode === 'markdown' || mode === 'both') {
    markdownPath = path.join(storeRoot, 'index.md');
    const markdown = renderContextIndexMarkdown(units, { rootDir: storeRoot });
    await store.writeFile(markdownPath, markdown);
  }

  if (mode === 'json' || mode === 'both') {
    jsonPath = path.join(storeRoot, 'context-index.v1.json');
    const payload = renderContextIndexJson(units, { rootDir: storeRoot });
    await store.writeFile(jsonPath, `${JSON.stringify(payload, null, 2)}\n`);
  }

  return {
    ...(markdownPath ? { markdownPath } : {}),
    ...(jsonPath ? { jsonPath } : {})
  };
}

export function createContextCommands(): Command {
  const cmd = new Command('ctx').description('Manage context units in Context/');

  cmd
    .command('list')
    .description('List all context units')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--json', 'Output as JSON')
    .action(async (options: { root?: string; json?: boolean }) => {
      const store = new ContextStore({ rootDir: resolveStoreRoot(options.root) });
      const units = await store.list();
      if (options.json) {
        process.stdout.write(`${JSON.stringify(units, null, 2)}\n`);
        return;
      }
      for (const unit of units) {
        process.stdout.write(
          `${unit.id}\t${unit.type}\t${unit.scope.level}\t${unit.validity.state}\t${unit.__meta.file}\n`
        );
      }
    });

  cmd
    .command('get')
    .description('Get a context unit by id')
    .argument('<id>', 'Context unit id (e.g., CTX-001)')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--json', 'Output as JSON')
    .action(async (id: string, options: { root?: string; json?: boolean }) => {
      const store = new ContextStore({ rootDir: resolveStoreRoot(options.root) });
      const unit = await store.get(id);
      if (!unit) {
        process.stderr.write(`Not found: ${id}\n`);
        process.exitCode = 1;
        return;
      }
      if (options.json) {
        process.stdout.write(`${JSON.stringify(unit, null, 2)}\n`);
        return;
      }
      process.stdout.write(`${formatContextUnitAsYaml(unit)}\n`);
    });

  cmd
    .command('validate')
    .description('Validate all context units against the schema')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .action(async (options: { root?: string }) => {
      const store = new ContextStore({ rootDir: resolveStoreRoot(options.root) });
      const { ok, errors } = await store.validate();
      if (ok) {
        process.stdout.write('OK\n');
        return;
      }
      process.stderr.write(`Validation failed (${errors.length} issues)\n`);
      for (const err of errors) {
        process.stderr.write(`- ${err}\n`);
      }
      process.exitCode = 1;
    });

  cmd
    .command('search')
    .description('Search context units (simple full-text)')
    .argument('<query>', 'Search query')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--json', 'Output as JSON')
    .action(async (query: string, options: { root?: string; json?: boolean }) => {
      const store = new ContextStore({ rootDir: resolveStoreRoot(options.root) });
      const results = await store.search(query);
      if (options.json) {
        process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);
        return;
      }
      for (const unit of results) {
        process.stdout.write(
          `${unit.id}\t${unit.type}\t${unit.scope.level}\t${unit.validity.state}\t${unit.__meta.file}\n`
        );
      }
    });

  cmd
    .command('semsearch')
    .description('Search context units (hashed embeddings; vector similarity)')
    .argument('<query>', 'Search query')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--limit <n>', 'Maximum results', '10')
    .option('--dims <n>', 'Embedding dimensions (hashed)', '512')
    .option('--profile <name>', 'Named retrieval profile for semsearch')
    .option(
      '--profile-file <path>',
      'Retrieval profile file path (default: docs/eval/profiles/retrieval-profiles.yml)'
    )
    .option('--include-deprecated', 'Include deprecated context units')
    .option('--diagnostics', 'Include semantic search diagnostics')
    .option('--no-cache', 'Disable persistent cache lookup for this run')
    .option('--json', 'Output as JSON')
    .action(
      async (
        query: string,
        options: {
          root?: string;
          limit: string;
          dims: string;
          profile?: string;
          profileFile?: string;
          includeDeprecated?: boolean;
          diagnostics?: boolean;
          cache?: boolean;
          json?: boolean;
        }
      ) => {
        const storeRoot = resolveStoreRoot(options.root);
        const runtime = await loadContextRuntime(storeRoot);
        const units = runtime.units;
        let profile: RetrievalProfile | undefined;
        if (options.profile) {
          profile = await requireRetrievalProfile(options.profile, options.profileFile);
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
        const cacheEnabled = options.cache !== false;

        let embeddingCache:
          | ReturnType<typeof precomputeSemanticEmbeddings>
          | undefined;
        let embeddingCacheHit: boolean | undefined;
        if (cacheEnabled && runtime.cacheKey) {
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
          const eligibleUnits = includeDeprecated
            ? units
            : units.filter((unit) => unit.validity.state !== 'deprecated');
          embeddingCache = precomputeSemanticEmbeddings(eligibleUnits, dims);
          embeddingCacheHit = false;
        }

        const results = semanticSearchContextUnits(units, query, {
          limit,
          dims,
          includeDeprecated,
          diagnostics: options.diagnostics ?? false,
          ...(embeddingCache ? { embeddingCache } : {})
        });

        if (options.json) {
          if (options.diagnostics) {
            process.stdout.write(
              `${JSON.stringify(
                {
                  query,
                  query_token_count: countSemanticSearchTokens(query),
                  dims,
                  limit,
                  ...(runtime.cacheKey
                    ? {
                        cache: {
                          key: runtime.cacheKey,
                          enabled: cacheEnabled,
                          embedding_cache_hit: embeddingCacheHit ?? null
                        }
                      }
                    : {}),
                  ...(profile ? { profile: profile.name } : {}),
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
            `Diagnostics: query_tokens=${countSemanticSearchTokens(query)}, dims=${dims}${runtime.cacheKey ? `, cache=${cacheEnabled ? (embeddingCacheHit ? 'embedding-hit' : 'embedding-miss') : 'disabled'}` : ''}\n`
          );
        }
        for (const r of results) {
          const diagnosticSuffix =
            options.diagnostics && r.diagnostics
              ? `\tq_tokens=${r.diagnostics.query_token_count}\tdims=${r.diagnostics.dims}\traw=${r.diagnostics.raw_score.toFixed(6)}`
              : '';
          process.stdout.write(
            `${r.unit.id}\t${r.score.toFixed(3)}\t${r.unit.type}\t${r.unit.scope.level}\t${r.unit.validity.state}\t${r.summary}${diagnosticSuffix}\n`
          );
        }
      }
    );

  cmd
    .command('add')
    .description('Add a new context unit from a YAML file')
    .requiredOption('--from <file>', 'Path to YAML file containing the context unit')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--id <id>', 'Override id (otherwise auto-assign next CTX-XXX)')
    .option('--out <file>', 'Write to a specific output file (default: Context/units/<id>.md)')
    .option('--no-index', 'Do not regenerate Context/index.md')
    .action(
      async (options: {
        from: string;
        root?: string;
        id?: string;
        out?: string;
        index?: boolean;
      }) => {
        const storeRoot = resolveStoreRoot(options.root);
        const unit = await readYamlDocumentFile(path.resolve(process.cwd(), options.from));
        const parsed = ContextUnitDraftSchema.safeParse(unit);
        if (!parsed.success) {
          process.stderr.write(`${parsed.error}\n`);
          process.exitCode = 1;
          return;
        }
        const addOptions: { idOverride?: string; outFile?: string } = {};
        if (options.id) addOptions.idOverride = options.id;
        if (options.out) addOptions.outFile = path.resolve(process.cwd(), options.out);

        const stored = await new ContextStore({ rootDir: storeRoot }).add(parsed.data, addOptions);
        process.stdout.write(`Added ${stored.id}\n`);
        if (options.index !== false) {
          await writeIndex(storeRoot);
        }
      }
    );

  cmd
    .command('update')
    .description('Replace an existing context unit from a YAML file')
    .argument('<id>', 'Context unit id (e.g., CTX-007)')
    .requiredOption('--from <file>', 'Path to YAML file containing the updated context unit')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--no-index', 'Do not regenerate Context/index.md')
    .action(async (id: string, options: { from: string; root?: string; index?: boolean }) => {
      const storeRoot = resolveStoreRoot(options.root);
      const unit = await readYamlDocumentFile(path.resolve(process.cwd(), options.from));
      const parsed = ContextUnitDraftSchema.safeParse(unit);
      if (!parsed.success) {
        process.stderr.write(`${parsed.error}\n`);
        process.exitCode = 1;
        return;
      }
      await new ContextStore({ rootDir: storeRoot }).update(id, parsed.data);
      process.stdout.write(`Updated ${id}\n`);
      if (options.index !== false) {
        await writeIndex(storeRoot);
      }
    });

  cmd
    .command('deprecate')
    .description('Mark a context unit as deprecated')
    .argument('<id>', 'Context unit id (e.g., CTX-007)')
    .requiredOption('--reviewed <date>', 'YYYY-MM-DD (validity.reviewed)')
    .requiredOption('--last-reviewed <date>', 'YYYY-MM-DD (last_reviewed)')
    .option('--reason <text>', 'Append deprecation reason to rationale')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--no-index', 'Do not regenerate Context/index.md')
    .action(
      async (
        id: string,
        options: {
          reviewed: string;
          lastReviewed: string;
          reason?: string;
          root?: string;
          index?: boolean;
        }
      ) => {
        const storeRoot = resolveStoreRoot(options.root);
        const deprecateOptions: { reviewed: string; lastReviewed: string; reason?: string } = {
          reviewed: options.reviewed,
          lastReviewed: options.lastReviewed
        };
        if (options.reason) deprecateOptions.reason = options.reason;

        await new ContextStore({ rootDir: storeRoot }).deprecate(id, deprecateOptions);
        process.stdout.write(`Deprecated ${id}\n`);
        if (options.index !== false) {
          await writeIndex(storeRoot);
        }
      }
    );

  cmd
    .command('index')
    .description('Regenerate Context/index.md from stored context units')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--mode <mode>', 'Index output mode: markdown|json|both', 'markdown')
    .action(async (options: { root?: string; mode: string }) => {
      const storeRoot = resolveStoreRoot(options.root);
      const mode = parseContextIndexMode(options.mode);
      const wrote = await writeIndex(storeRoot, { mode });
      if (wrote.markdownPath) {
        process.stdout.write(`Wrote ${path.relative(process.cwd(), wrote.markdownPath)}\n`);
      }
      if (wrote.jsonPath) {
        process.stdout.write(`Wrote ${path.relative(process.cwd(), wrote.jsonPath)}\n`);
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
    .option('--embeddings', 'Also warm semsearch embedding cache')
    .option('--dims <n>', 'Embedding dimensions for semsearch cache', '512')
    .option('--json', 'Output as JSON')
    .action(
      async (options: {
        root?: string;
        includeDeprecated?: boolean;
        embeddings?: boolean;
        dims: string;
        json?: boolean;
      }) => {
        const storeRoot = resolveStoreRoot(options.root);
        const runtime = await loadContextRuntime(storeRoot);
        if (!runtime.snapshot || !runtime.cacheKey) {
          throw new Error(
            'ctx cache warm currently requires the default Context store (run from project root without --root overrides)'
          );
        }
        const includeDeprecated = options.includeDeprecated ?? false;
        const dims = parsePositiveIntOrThrow(options.dims, '--dims');
        const retrieval = await warmRetrievalCorpusCache({
          units: runtime.units,
          fingerprints: runtime.snapshot.fingerprints,
          includeDeprecated,
          projectRoot: runtime.projectRoot
        });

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
            fingerprints: runtime.snapshot.fingerprints,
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
                  cache_path: path.relative(process.cwd(), retrieval.cachePath).replaceAll('\\', '/'),
                  units_count: retrieval.units_count,
                  include_deprecated: retrieval.include_deprecated
                },
                ...(embeddings
                  ? {
                      semsearch: {
                        cache_path: path
                          .relative(process.cwd(), embeddings.cachePath)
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
          `Wrote retrieval cache: ${path.relative(process.cwd(), retrieval.cachePath).replaceAll('\\', '/')}\n`
        );
        if (embeddings) {
          process.stdout.write(
            `Wrote semsearch cache: ${path.relative(process.cwd(), embeddings.cachePath).replaceAll('\\', '/')} (dims=${embeddings.dims})\n`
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
        const storeRoot = resolveStoreRoot(options.root);
        const runtime = await loadContextRuntime(storeRoot);
        if (!runtime.snapshot || !runtime.cacheKey) {
          throw new Error(
            'ctx cache status currently requires the default Context store (run from project root without --root overrides)'
          );
        }
        const includeDeprecated = options.includeDeprecated ?? false;
        const dims = parsePositiveIntOrThrow(options.dims, '--dims');
        const retrieval = await getRetrievalCorpusCacheStatus({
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
                semsearch
              },
              null,
              2
            )}\n`
          );
          return;
        }

        process.stdout.write(`Cache key: ${runtime.cacheKey}\n`);
        process.stdout.write(
          `Retrieval: ${retrieval.exists ? 'HIT' : 'MISS'} (${retrieval.cache_path})\n`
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
      const storeRoot = resolveStoreRoot(options.root);
      const runtime = await loadContextRuntime(storeRoot);
      if (!runtime.snapshot || !runtime.cacheKey) {
        throw new Error(
          'ctx cache clear currently requires the default Context store (run from project root without --root overrides)'
        );
      }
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

  cmd
    .command('package')
    .description('Build a minimal, budgeted context package for a task/goal')
    .argument('[task]', 'Task description (optional)')
    .option('--task <text>', 'Task description (overrides positional argument)')
    .option('--goal <id...>', 'Goal ids to anchor retrieval (default: active goals)', [])
    .option(
      '--goal-file <path>',
      'Goals registry path (default: agent-cognition-research/registries/goals_registry.md)'
    )
    .option('--component <id...>', 'Component ids to anchor retrieval', [])
    .option('--layer <n>', 'Retrieval depth (1-4)', '3')
    .option(
      '--budget <chars>',
      'Character budget (applies to YAML size)',
      `${DEFAULT_RETRIEVAL_DEFAULTS.budgetChars}`
    )
    .option('--max-units <n>', 'Maximum units to include', '20')
    .option('--profile <name>', 'Named retrieval profile for context packaging')
    .option(
      '--profile-file <path>',
      'Retrieval profile file path (default: docs/eval/profiles/retrieval-profiles.yml)'
    )
    .option('--w-core-type <n>', 'Score weight for core type matches')
    .option('--w-core-applies <n>', 'Score weight for broad applies_to matches')
    .option('--w-goal <n>', 'Score weight for goal-linked context matches')
    .option('--w-component <n>', 'Score weight for component-linked matches')
    .option('--w-task-token <n>', 'Score weight per matched task token')
    .option('--w-related <n>', 'Score weight for related-context expansion')
    .option(
      '--strategy <name>',
      'Retrieval strategy: legacy|hybrid-v2|adaptive-v1',
      DEFAULT_RETRIEVAL_DEFAULTS.strategy
    )
    .option('--hybrid-lexical-rarity <n>', 'Hybrid-v2 lexical rarity boost')
    .option('--hybrid-related-proximity <n>', 'Hybrid-v2 related proximity boost')
    .option('--include-deprecated', 'Include deprecated context units')
    .option('--diagnostics', 'Include retrieval diagnostics (score breakdown and exclusions)')
    .option(
      '--explain',
      'Include explain payload with normalized score contributions and exclusion reasons'
    )
    .option('--format <fmt>', 'Output format: summary|ids|yaml', 'summary')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--no-cache', 'Disable persistent cache lookup for this run')
    .option('--json', 'Output as JSON')
    .action(
      async (
        taskArg: string | undefined,
        options: {
          task?: string;
          goal: string[];
          goalFile?: string;
          component: string[];
          layer: string;
          budget: string;
          maxUnits: string;
          profile?: string;
          profileFile?: string;
          wCoreType?: string;
          wCoreApplies?: string;
          wGoal?: string;
          wComponent?: string;
          wTaskToken?: string;
          wRelated?: string;
          strategy?: string;
          hybridLexicalRarity?: string;
          hybridRelatedProximity?: string;
          includeDeprecated?: boolean;
          diagnostics?: boolean;
          explain?: boolean;
          format: string;
          root?: string;
          cache?: boolean;
          json?: boolean;
        }
      ) => {
        const storeRoot = resolveStoreRoot(options.root);
        const runtime = await loadContextRuntime(storeRoot);
        const units = runtime.units;
        let profile: RetrievalProfile | undefined;
        if (options.profile) {
          profile = await requireRetrievalProfile(options.profile, options.profileFile);
          if (!profile.package) {
            throw new Error(`Profile ${profile.name} does not define package settings`);
          }
        }

        const canUseSnapshotGoals = !options.goalFile && runtime.snapshot !== undefined;
        const snapshotGoalById = runtime.snapshot
          ? new Map(runtime.snapshot.payload.goals.map((goal) => [goal.id, goal]))
          : undefined;
        const goalStore = canUseSnapshotGoals
          ? undefined
          : new GoalStore(options.goalFile ? { registryPath: options.goalFile } : undefined);
        let selectedGoals: ContextPackageGoal[] = [];
        if (options.goal.length > 0) {
          for (const goalId of options.goal) {
            const goal = snapshotGoalById?.get(goalId) ?? (goalStore ? await goalStore.get(goalId) : undefined);
            if (!goal) {
              throw new Error(`Goal not found: ${goalId}`);
            }
            selectedGoals.push({
              id: goal.id,
              statement: goal.statement,
              related_context: goal.related_context
            });
          }
        } else {
          let allGoals: Awaited<ReturnType<GoalStore['list']>>;
          if (canUseSnapshotGoals && runtime.snapshot) {
            allGoals = runtime.snapshot.payload.goals;
          } else {
            const liveGoalStore =
              goalStore ?? new GoalStore(options.goalFile ? { registryPath: options.goalFile } : undefined);
            allGoals = await liveGoalStore.list();
          }
          selectedGoals = allGoals
            .filter((g) => g.status === 'active')
            .map((g) => ({ id: g.id, statement: g.statement, related_context: g.related_context }));
        }

        let layer = parsePositiveIntOrThrow(options.layer, '--layer');
        if (layer < 1 || layer > 4) {
          throw new Error(`Invalid --layer ${options.layer}; expected 1..4`);
        }
        let budgetChars = parsePositiveIntOrThrow(options.budget, '--budget');
        let maxUnits = parsePositiveIntOrThrow(options.maxUnits, '--max-units');

        if (profile?.package?.layer !== undefined && !wasFlagProvided('--layer')) {
          layer = profile.package.layer;
        }
        if (profile?.package?.budget_chars !== undefined && !wasFlagProvided('--budget')) {
          budgetChars = profile.package.budget_chars;
        }
        if (profile?.package?.max_units !== undefined && !wasFlagProvided('--max-units')) {
          maxUnits = profile.package.max_units;
        }

        let strategy: RetrievalStrategy = options.strategy
          ? parseRetrievalStrategyOrThrow(options.strategy)
          : DEFAULT_RETRIEVAL_DEFAULTS.strategy;
        if (profile?.package?.strategy && !wasFlagProvided('--strategy')) {
          strategy = profile.package.strategy;
        }

        const profileWeights = profile ? profileWeightsToRetrievalWeights(profile) : undefined;
        const weights: Partial<RetrievalWeights> = { ...(profileWeights ?? {}) };
        if (options.wCoreType !== undefined) {
          weights.core_type = parseFloatOrThrow(options.wCoreType, '--w-core-type');
        }
        if (options.wCoreApplies !== undefined) {
          weights.core_applies = parseFloatOrThrow(options.wCoreApplies, '--w-core-applies');
        }
        if (options.wGoal !== undefined) {
          weights.goal = parseFloatOrThrow(options.wGoal, '--w-goal');
        }
        if (options.wComponent !== undefined) {
          weights.component = parseFloatOrThrow(options.wComponent, '--w-component');
        }
        if (options.wTaskToken !== undefined) {
          weights.task_token = parseFloatOrThrow(options.wTaskToken, '--w-task-token');
        }
        if (options.wRelated !== undefined) {
          weights.related = parseFloatOrThrow(options.wRelated, '--w-related');
        }

        const hybridV2: Partial<HybridV2Settings> = {};
        if (profile?.package?.hybrid_v2?.lexical_rarity_boost !== undefined) {
          hybridV2.lexical_rarity_boost = profile.package.hybrid_v2.lexical_rarity_boost;
        }
        if (profile?.package?.hybrid_v2?.related_proximity_boost !== undefined) {
          hybridV2.related_proximity_boost = profile.package.hybrid_v2.related_proximity_boost;
        }
        if (options.hybridLexicalRarity !== undefined) {
          hybridV2.lexical_rarity_boost = parseFloatOrThrow(
            options.hybridLexicalRarity,
            '--hybrid-lexical-rarity'
          );
        }
        if (options.hybridRelatedProximity !== undefined) {
          hybridV2.related_proximity_boost = parseFloatOrThrow(
            options.hybridRelatedProximity,
            '--hybrid-related-proximity'
          );
        }

        const hasWeightOverrides = Object.keys(weights).length > 0;
        const hasHybridOverrides = Object.keys(hybridV2).length > 0;
        const taskRaw = (options.task ?? taskArg)?.trim();
        const task = taskRaw && taskRaw.length > 0 ? taskRaw : undefined;
        const includeDeprecated =
          options.includeDeprecated ?? profile?.package?.include_deprecated ?? false;
        const cacheEnabled = options.cache !== false;
        let componentCatalog = [] as Awaited<ReturnType<ComponentStore['list']>>;
        if (strategy === 'adaptive-v1') {
          if (runtime.snapshot) {
            componentCatalog = runtime.snapshot.payload.components;
          } else {
            try {
              componentCatalog = await new ComponentStore().list();
            } catch {
              componentCatalog = [];
            }
          }
        }

        const retrievalCaches =
          cacheEnabled && runtime.cacheKey
            ? await getOrCreateRetrievalCorpusCache({
                units,
                key: runtime.cacheKey,
                includeDeprecated,
                projectRoot: runtime.projectRoot
              })
            : undefined;

        const pkg = buildContextPackage({
          units,
          ...(task ? { task } : {}),
          goals: selectedGoals,
          components: options.component,
          ...(strategy === 'adaptive-v1' ? { componentCatalog } : {}),
          layer,
          budgetChars,
          maxUnits,
          strategy,
          includeDeprecated,
          ...(hasWeightOverrides ? { weights } : {}),
          ...(hasHybridOverrides ? { hybridV2 } : {}),
          ...(options.diagnostics ? { diagnostics: true } : {}),
          ...(options.explain ? { explain: true } : {}),
          ...(retrievalCaches
            ? {
                haystackCache: retrievalCaches.caches.haystackCache,
                tokenDocumentFrequency: retrievalCaches.caches.token_df,
                relatedGraph: retrievalCaches.caches.related_graph,
                costCharsById: retrievalCaches.caches.cost_chars_by_id
              }
            : {})
        });

        if (pkg.missing_context_ids.length > 0) {
          process.stderr.write(
            `Warning: missing context ids referenced by goals: ${pkg.missing_context_ids.join(', ')}\n`
          );
        }

        if (options.json) {
          process.stdout.write(
            `${JSON.stringify(
              {
                ...(profile ? { profile: profile.name } : {}),
                ...(runtime.cacheKey
                  ? {
                      cache: {
                        key: runtime.cacheKey,
                        enabled: cacheEnabled,
                        retrieval_cache_hit: retrievalCaches?.cacheHit ?? null
                      }
                    }
                  : {}),
                ...pkg
              },
              null,
              2
            )}\n`
          );
          return;
        }

        const fmt = options.format.trim().toLowerCase();
        if (fmt === 'ids') {
          for (const u of pkg.units) process.stdout.write(`${u.unit.id}\n`);
          return;
        }

        if (fmt === 'yaml') {
          for (const u of pkg.units) {
            process.stdout.write(`---\n${formatContextUnitAsYaml(u.unit)}\n`);
          }
          return;
        }

        if (fmt !== 'summary') {
          throw new Error(`Invalid --format ${options.format}; expected summary|ids|yaml`);
        }

        if (pkg.task) process.stdout.write(`Task: ${pkg.task}\n`);
        if (profile) process.stdout.write(`Profile: ${profile.name}\n`);
        if (pkg.strategy !== 'legacy' || wasFlagProvided('--strategy')) {
          process.stdout.write(`Strategy: ${pkg.strategy}\n`);
        }
        if (pkg.goals.length > 0)
          process.stdout.write(`Goals: ${pkg.goals.map((g) => g.id).join(', ')}\n`);
        if (pkg.components.length > 0)
          process.stdout.write(`Components: ${pkg.components.join(', ')}\n`);
        process.stdout.write(
          `Budget: ${pkg.budget.used}/${pkg.budget.chars} chars (YAML), Units: ${pkg.units.length}${pkg.truncated ? ' (truncated)' : ''}\n`
        );
        if (options.diagnostics && pkg.diagnostics) {
          const w = pkg.diagnostics.weights;
          process.stdout.write(
            `Weights: core_type=${w.core_type}, core_applies=${w.core_applies}, goal=${w.goal}, component=${w.component}, task_token=${w.task_token}, related=${w.related}\n`
          );
        }
        process.stdout.write('Return:\n');
        for (const entry of pkg.units) {
          const why = entry.why.length > 0 ? entry.why.join('; ') : 'matched';
          process.stdout.write(
            `- ${entry.unit.id}: ${entry.summary} (${entry.unit.type}) - ${why}\n`
          );
          if (options.diagnostics && entry.score_breakdown && entry.score_breakdown.length > 0) {
            const breakdownText = entry.score_breakdown
              .map((item) => {
                const normalizedPct =
                  item.normalized !== undefined ? `(${(item.normalized * 100).toFixed(1)}%)` : '';
                return `${item.reason}:${item.delta}${normalizedPct}`;
              })
              .join(', ');
            process.stdout.write(`  score=${entry.score} [${breakdownText}]\n`);
          }
        }
        if (options.diagnostics && pkg.diagnostics) {
          process.stdout.write('Excluded:\n');
          if (pkg.diagnostics.exclusions.length === 0) {
            process.stdout.write('- none\n');
          } else {
            for (const item of pkg.diagnostics.exclusions) {
              process.stdout.write(`- ${item.id}: ${item.reason}\n`);
            }
          }
        }
        if (options.explain && pkg.explanation) {
          process.stdout.write('Explain:\n');
          if (pkg.explanation.adaptive_v1) {
            process.stdout.write(
              `- adaptive task family: ${pkg.explanation.adaptive_v1.task_family}\n`
            );
            if (pkg.explanation.adaptive_v1.inferred_components.length > 0) {
              process.stdout.write(
                `- inferred components: ${pkg.explanation.adaptive_v1.inferred_components.join(', ')}\n`
              );
            }
          }
          process.stdout.write(
            `- layer=${pkg.explanation.layer}, budget=${pkg.explanation.budget.used}/${pkg.explanation.budget.chars}, truncated=${pkg.explanation.budget.truncated}\n`
          );
          process.stdout.write(
            `- exclusions: ${pkg.explanation.exclusions.length === 0 ? 'none' : pkg.explanation.exclusions.map((item) => `${item.id}:${item.reason}`).join(', ')}\n`
          );
        }
      }
    );

  const suggestCmd = cmd
    .command('suggest')
    .description('Generate proactive context suggestions from change signals')
    .option('--from-diff', 'Use git diff (staged + unstaged) instead of status')
    .option('--since <ref>', 'Use git diff from ref..HEAD')
    .option('--component <id...>', 'Restrict to component ids', [])
    .option('--dir <path>', 'Suggestion store dir (default: .cad/suggestions)')
    .option('--json', 'Output as JSON')
    .action(
      async (options: {
        fromDiff?: boolean;
        since?: string;
        component: string[];
        dir?: string;
        json?: boolean;
      }) => {
        let componentLocations: Array<{ id: string; path: string }> = [];
        try {
          const components = await new ComponentStore().list();
          componentLocations = components.map((comp) => ({
            id: comp.id,
            path: comp.location.path
          }));
        } catch {
          componentLocations = [];
        }

        const batch = await generateContextSuggestionBatch({
          fromDiff: options.fromDiff ?? false,
          ...(options.since ? { since: options.since } : {}),
          ...(options.component.length > 0 ? { components: options.component } : {}),
          ...(componentLocations.length > 0 ? { componentLocations } : {}),
          ...(options.dir ? { suggestionsDir: options.dir } : {})
        });

        if (options.json) {
          process.stdout.write(`${JSON.stringify(batch, null, 2)}\n`);
          return;
        }

        process.stdout.write(
          `Generated ${batch.suggestions.length} suggestion(s) from ${batch.signal.mode} signals\n`
        );
        for (const item of batch.suggestions) {
          process.stdout.write(`- ${item.id}\t${item.reason}\t${item.title}\n`);
        }
      }
    );

  suggestCmd
    .command('list')
    .description('List stored context suggestions')
    .option('--status <state>', 'Filter by status: open|applied|dismissed')
    .option('--dir <path>', 'Suggestion store dir (default: .cad/suggestions)')
    .option('--json', 'Output as JSON')
    .action(async (options: { status?: string; dir?: string; json?: boolean }) => {
      const status = options.status ? parseSuggestionStatusOrThrow(options.status) : undefined;
      const suggestions = await listContextSuggestions({
        ...(status ? { status } : {}),
        ...(options.dir ? { suggestionsDir: options.dir } : {})
      });
      if (options.json) {
        process.stdout.write(`${JSON.stringify(suggestions, null, 2)}\n`);
        return;
      }
      for (const item of suggestions) {
        process.stdout.write(`${item.id}\t${item.status}\t${item.reason}\t${item.title}\n`);
      }
    });

  suggestCmd
    .command('apply')
    .description('Apply a stored context suggestion and create a context unit')
    .argument('<id>', 'Suggestion id')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--dir <path>', 'Suggestion store dir (default: .cad/suggestions)')
    .option('--no-index', 'Do not regenerate Context/index.md')
    .option('--json', 'Output as JSON')
    .action(
      async (
        id: string,
        options: { root?: string; dir?: string; index?: boolean; json?: boolean }
      ) => {
        const result = await applyContextSuggestion({
          id,
          ...(options.root ? { contextRoot: options.root } : {}),
          ...(options.dir ? { suggestionsDir: options.dir } : {}),
          ...(options.index !== undefined ? { writeIndex: options.index } : {})
        });
        if (options.json) {
          process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
          return;
        }
        process.stdout.write(`Applied ${result.suggestion.id} -> ${result.applied.id}\n`);
      }
    );

  suggestCmd
    .command('dismiss')
    .description('Dismiss a stored context suggestion')
    .argument('<id>', 'Suggestion id')
    .option('--reason <text>', 'Dismissal reason')
    .option('--dir <path>', 'Suggestion store dir (default: .cad/suggestions)')
    .option('--json', 'Output as JSON')
    .action(async (id: string, options: { reason?: string; dir?: string; json?: boolean }) => {
      const result = await dismissContextSuggestion({
        id,
        ...(options.reason ? { reason: options.reason } : {}),
        ...(options.dir ? { suggestionsDir: options.dir } : {})
      });
      if (options.json) {
        process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
        return;
      }
      process.stdout.write(`Dismissed ${result.id}\n`);
    });

  const feedbackCmd = cmd
    .command('feedback')
    .description('Capture retrieval feedback for adaptive profile tuning');

  feedbackCmd
    .command('add')
    .description('Record retrieval feedback event (accepted/rejected context ids)')
    .requiredOption('--task <text>', 'Task description')
    .option('--accepted <id...>', 'Accepted context ids', [])
    .option('--rejected <id...>', 'Rejected context ids', [])
    .option('--profile <name>', 'Profile used for retrieval')
    .option('--strategy <name>', 'Retrieval strategy: legacy|hybrid-v2|adaptive-v1')
    .option('--top-k <n>', 'Top-k used for evaluation')
    .option('--notes <text>', 'Optional notes')
    .option('--file <path>', 'Feedback JSONL path (default: .cad/feedback/events.jsonl)')
    .option('--json', 'Output as JSON')
    .action(
      async (options: {
        task: string;
        accepted: string[];
        rejected: string[];
        profile?: string;
        strategy?: string;
        topK?: string;
        notes?: string;
        file?: string;
        json?: boolean;
      }) => {
        if (options.accepted.length === 0 && options.rejected.length === 0) {
          throw new Error('At least one --accepted or --rejected id is required');
        }
        const strategy = options.strategy
          ? parseRetrievalStrategyOrThrow(options.strategy)
          : undefined;
        const topK = options.topK ? parsePositiveIntOrThrow(options.topK, '--top-k') : undefined;
        const event = await recordRetrievalFeedback(
          {
            task: options.task,
            accepted_ids: options.accepted,
            rejected_ids: options.rejected,
            ...(options.profile ? { profile: options.profile } : {}),
            ...(strategy ? { strategy } : {}),
            ...(topK !== undefined ? { top_k: topK } : {}),
            ...(options.notes ? { notes: options.notes } : {})
          },
          options.file ? { filePath: options.file } : undefined
        );
        if (options.json) {
          process.stdout.write(`${JSON.stringify(event, null, 2)}\n`);
          return;
        }
        process.stdout.write(`Recorded feedback event ${event.id}\n`);
      }
    );

  feedbackCmd
    .command('summary')
    .description('Summarize stored retrieval feedback events')
    .option('--file <path>', 'Feedback JSONL path (default: .cad/feedback/events.jsonl)')
    .option('--json', 'Output as JSON')
    .action(async (options: { file?: string; json?: boolean }) => {
      const events = await readRetrievalFeedbackEvents(
        options.file ? { filePath: options.file } : undefined
      );
      const summary = computeFeedbackAggregateMetrics(events);
      if (options.json) {
        process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
        return;
      }
      process.stdout.write(
        `Feedback events: ${summary.total_events}, acceptance: ${(summary.acceptance_rate * 100).toFixed(1)}%\n`
      );
    });

  cmd
    .command('doctor')
    .description('Run context quality guardrails and surface actionable findings')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--max-findings <n>', 'Limit number of findings emitted')
    .option('--format <fmt>', 'Output format: text|json|markdown', 'text')
    .option('--out <file>', 'Write report output to file')
    .option('--json', 'Output as JSON')
    .action(
      async (options: {
        root?: string;
        maxFindings?: string;
        format?: string;
        out?: string;
        json?: boolean;
      }) => {
        const maxFindings = options.maxFindings
          ? parsePositiveIntOrThrow(options.maxFindings, '--max-findings')
          : undefined;
        const report = await runContextDoctor({
          ...(options.root ? { contextRoot: options.root } : {}),
          ...(maxFindings !== undefined ? { maxFindings } : {})
        });

        const requestedFormat = options.json
          ? 'json'
          : (options.format ?? 'text').trim().toLowerCase();
        if (
          requestedFormat !== 'text' &&
          requestedFormat !== 'json' &&
          requestedFormat !== 'markdown'
        ) {
          throw new Error(`Invalid --format ${options.format}; expected text|json|markdown`);
        }

        let rendered = '';
        if (requestedFormat === 'json') {
          rendered = `${JSON.stringify(report, null, 2)}\n`;
        } else if (requestedFormat === 'markdown') {
          rendered = `${renderContextDoctorMarkdown(report)}\n`;
        } else {
          const lines: string[] = [];
          lines.push(
            `Context doctor findings: ${report.summary.total} (high=${report.summary.by_severity.high ?? 0}, medium=${report.summary.by_severity.medium ?? 0}, low=${report.summary.by_severity.low ?? 0})`
          );
          if (report.grouped_by_unit.length > 0) {
            lines.push('Grouped remediation:');
            for (const group of report.grouped_by_unit) {
              lines.push(
                `- ${group.unit_id} (${group.highest_severity}, ${group.finding_count}) categories=${group.categories.join(', ')}`
              );
              lines.push(`  remediation: ${group.remediation}`);
            }
          }
          lines.push('Detailed findings:');
          for (const finding of report.findings) {
            lines.push(
              `- ${finding.severity.toUpperCase()} ${finding.unit_id} ${finding.category}: ${finding.message}`
            );
          }
          rendered = `${lines.join('\n')}\n`;
        }

        if (options.out) {
          const outPath = path.resolve(process.cwd(), options.out);
          await fs.mkdir(path.dirname(outPath), { recursive: true });
          await fs.writeFile(outPath, rendered, 'utf8');
          process.stdout.write(`Wrote ${path.relative(process.cwd(), outPath)}\n`);
          if (!options.json && requestedFormat === 'text') {
            return;
          }
        }

        process.stdout.write(rendered);
      }
    );

  cmd
    .command('eval')
    .description('Evaluate retrieval quality against a YAML suite')
    .requiredOption('--suite <path>', 'Path to retrieval evaluation suite YAML')
    .option('--mode <mode>', 'Evaluation mode: package|semsearch|both', 'both')
    .option('--top-k <n>', 'Top-k cutoff for precision/recall/MRR', '10')
    .option('--package-profile <name>', 'Named retrieval profile for package evaluation')
    .option('--semsearch-profile <name>', 'Named retrieval profile for semsearch evaluation')
    .option(
      '--profile-file <path>',
      'Retrieval profile file path (default: docs/eval/profiles/retrieval-profiles.yml)'
    )
    .option('--goal-file <path>', 'Goals registry path')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--no-cache', 'Disable persistent cache lookup for this run')
    .option('--json', 'Output as JSON')
    .option('--out <file>', 'Write JSON report to file')
    .action(
      async (options: {
        suite: string;
        mode: string;
        topK: string;
        packageProfile?: string;
        semsearchProfile?: string;
        profileFile?: string;
        goalFile?: string;
        root?: string;
        cache?: boolean;
        json?: boolean;
        out?: string;
      }) => {
        const mode = options.mode.trim().toLowerCase();
        if (mode !== 'package' && mode !== 'semsearch' && mode !== 'both') {
          throw new Error(`Invalid --mode ${options.mode}; expected package|semsearch|both`);
        }

        const topK = parsePositiveIntOrThrow(options.topK, '--top-k');
        const loadedSuite = await loadEvalSuiteFromPath(options.suite);
        const suitePath = loadedSuite.suitePath;
        const suite = loadedSuite.suite;
        const storeRoot = resolveStoreRoot(options.root);
        const runtime = await loadContextRuntime(storeRoot);
        const units = runtime.units;
        const cacheEnabled = options.cache !== false;

        const goalsSource =
          !options.goalFile && runtime.snapshot
            ? runtime.snapshot.payload.goals
            : await new GoalStore(
                options.goalFile ? { registryPath: options.goalFile } : undefined
              ).list();
        const goals = goalsSource.map(
          (goal): RetrievalEvalGoal => ({
            id: goal.id,
            statement: goal.statement,
            related_context: goal.related_context,
            status: goal.status
          })
        );

        let packageProfile: RetrievalProfile | undefined;
        let semsearchProfile: RetrievalProfile | undefined;
        if (options.packageProfile) {
          packageProfile = await requireRetrievalProfile(
            options.packageProfile,
            options.profileFile
          );
          if (!packageProfile.package) {
            throw new Error(`Profile ${packageProfile.name} does not define package settings`);
          }
        }
        if (options.semsearchProfile) {
          semsearchProfile = await requireRetrievalProfile(
            options.semsearchProfile,
            options.profileFile
          );
          if (!semsearchProfile.semsearch) {
            throw new Error(`Profile ${semsearchProfile.name} does not define semsearch settings`);
          }
        }
        const packageProfileWeights = packageProfile
          ? profileWeightsToRetrievalWeights(packageProfile)
          : undefined;
        const packageIncludeDeprecated = packageProfile?.package?.include_deprecated ?? false;
        const semsearchIncludeDeprecated = semsearchProfile?.semsearch?.include_deprecated ?? false;
        const semsearchDims = semsearchProfile?.semsearch?.dims ?? 512;
        const packageModeEnabled = mode === 'package' || mode === 'both';
        const semsearchModeEnabled = mode === 'semsearch' || mode === 'both';
        const packageProfileConfig = packageProfile?.package;
        const semsearchProfileConfig = semsearchProfile?.semsearch;

        const retrievalCaches =
          cacheEnabled && runtime.cacheKey && packageModeEnabled
            ? await getOrCreateRetrievalCorpusCache({
                units,
                key: runtime.cacheKey,
                includeDeprecated: packageIncludeDeprecated,
                projectRoot: runtime.projectRoot
              })
            : undefined;

        const semsearchEmbedding =
          cacheEnabled && runtime.cacheKey && semsearchModeEnabled
            ? await loadSemsearchEmbeddingCache({
                key: runtime.cacheKey,
                dims: semsearchDims,
                includeDeprecated: semsearchIncludeDeprecated,
                projectRoot: runtime.projectRoot
              })
            : undefined;

        const report = evaluateRetrievalSuite({
          suite,
          units,
          goals,
          mode: mode as RetrievalEvalMode,
          topK,
          ...(packageModeEnabled
            ? {
                packageOptions: {
                  ...(packageProfileConfig?.layer !== undefined
                    ? { layer: packageProfileConfig.layer }
                    : {}),
                  ...(packageProfileConfig?.budget_chars !== undefined
                    ? { budgetChars: packageProfileConfig.budget_chars }
                    : {}),
                  ...(packageProfileConfig?.max_units !== undefined
                    ? { maxUnits: packageProfileConfig.max_units }
                    : {}),
                  ...(packageProfileConfig?.include_deprecated !== undefined
                    ? { includeDeprecated: packageProfileConfig.include_deprecated }
                    : {}),
                  ...(packageProfileConfig?.strategy !== undefined
                    ? { strategy: packageProfileConfig.strategy }
                    : {}),
                  ...(packageProfileConfig?.hybrid_v2 !== undefined
                    ? {
                        hybridV2: {
                          ...(packageProfileConfig.hybrid_v2.lexical_rarity_boost !== undefined
                            ? {
                                lexical_rarity_boost: packageProfileConfig.hybrid_v2.lexical_rarity_boost
                              }
                            : {}),
                          ...(packageProfileConfig.hybrid_v2.related_proximity_boost !== undefined
                            ? {
                                related_proximity_boost:
                                  packageProfileConfig.hybrid_v2.related_proximity_boost
                              }
                            : {})
                        }
                      }
                    : {}),
                  ...(packageProfileWeights ? { weights: packageProfileWeights } : {}),
                  ...(retrievalCaches
                    ? {
                        haystackCache: retrievalCaches.caches.haystackCache,
                        tokenDocumentFrequency: retrievalCaches.caches.token_df,
                        relatedGraph: retrievalCaches.caches.related_graph,
                        costCharsById: retrievalCaches.caches.cost_chars_by_id
                      }
                    : {})
                }
              }
            : {}),
          ...(semsearchModeEnabled
            ? {
                semsearchOptions: {
                  ...(semsearchProfileConfig?.limit !== undefined
                    ? { limit: semsearchProfileConfig.limit }
                    : {}),
                  ...(semsearchProfileConfig?.dims !== undefined
                    ? { dims: semsearchProfileConfig.dims }
                    : {}),
                  ...(semsearchProfileConfig?.include_deprecated !== undefined
                    ? { includeDeprecated: semsearchProfileConfig.include_deprecated }
                    : {}),
                  ...(semsearchEmbedding?.cacheHit
                    ? { embeddingCache: semsearchEmbedding.cache }
                    : {})
                }
              }
            : {})
        });

        if (options.out) {
          const outPath = path.resolve(process.cwd(), options.out);
          await fs.mkdir(path.dirname(outPath), { recursive: true });
          await fs.writeFile(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
        }

        if (options.json) {
          process.stdout.write(
            `${JSON.stringify(
              {
                ...(packageProfile ? { package_profile: packageProfile.name } : {}),
                ...(semsearchProfile ? { semsearch_profile: semsearchProfile.name } : {}),
                ...(runtime.cacheKey
                  ? {
                      cache: {
                        key: runtime.cacheKey,
                        enabled: cacheEnabled,
                        retrieval_cache_hit: retrievalCaches?.cacheHit ?? null,
                        semsearch_embedding_cache_hit:
                          semsearchEmbedding?.cacheHit ?? null
                      }
                    }
                  : {}),
                ...report
              },
              null,
              2
            )}\n`
          );
          return;
        }

        process.stdout.write(
          `Suite: ${suite.metadata?.name ?? path.basename(suitePath)} (${suite.cases.length} cases), Mode: ${mode}, Top-k: ${topK}\n`
        );
        if (packageProfile) process.stdout.write(`Package profile: ${packageProfile.name}\n`);
        if (semsearchProfile) process.stdout.write(`Semsearch profile: ${semsearchProfile.name}\n`);
        if (report.package) {
          process.stdout.write(
            `package: P@k=${report.package.macro.precision_at_k.toFixed(3)} R@k=${report.package.macro.recall_at_k.toFixed(3)} MRR@k=${report.package.macro.mrr_at_k.toFixed(3)}\n`
          );
          if (report.package.zero_hit_case_ids && report.package.zero_hit_case_ids.length > 0) {
            process.stdout.write(
              `package zero-hit: ${report.package.zero_hit_case_ids.join(', ')}\n`
            );
          }
        }
        if (report.semsearch) {
          process.stdout.write(
            `semsearch: P@k=${report.semsearch.macro.precision_at_k.toFixed(3)} R@k=${report.semsearch.macro.recall_at_k.toFixed(3)} MRR@k=${report.semsearch.macro.mrr_at_k.toFixed(3)}\n`
          );
          if (report.semsearch.zero_hit_case_ids && report.semsearch.zero_hit_case_ids.length > 0) {
            process.stdout.write(
              `semsearch zero-hit: ${report.semsearch.zero_hit_case_ids.join(', ')}\n`
            );
          }
        }
        if (options.out) {
          process.stdout.write(
            `Wrote ${path.relative(process.cwd(), path.resolve(process.cwd(), options.out))}\n`
          );
        }
      }
    );

  cmd
    .command('tune')
    .description('Tune retrieval profiles against one or more YAML suites (deterministic)')
    .requiredOption('--suite <path...>', 'Path(s) to retrieval evaluation suite YAML')
    .requiredOption('--out <file>', 'Write JSON tuning report to file')
    .option('--mode <mode>', 'Tuning mode: package|semsearch|both', 'both')
    .option(
      '--objective <objective>',
      'Tuning objective: macro|worst_suite_recall (default: worst_suite_recall for multi-suite)'
    )
    .option('--top-k <n>', 'Top-k cutoff for precision/recall/MRR', '10')
    .option('--profile-file <path>', 'Optional retrieval profile file to use as candidate set')
    .option('--feedback-file <path>', 'Optional retrieval feedback JSONL file')
    .option('--goal-file <path>', 'Goals registry path')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--json', 'Also print JSON report to stdout')
    .action(
      async (options: {
        suite: string[];
        out: string;
        mode: string;
        objective?: string;
        topK: string;
        profileFile?: string;
        feedbackFile?: string;
        goalFile?: string;
        root?: string;
        json?: boolean;
      }) => {
        const mode = options.mode.trim().toLowerCase();
        if (mode !== 'package' && mode !== 'semsearch' && mode !== 'both') {
          throw new Error(`Invalid --mode ${options.mode}; expected package|semsearch|both`);
        }

        const topK = parsePositiveIntOrThrow(options.topK, '--top-k');
        const loadedSuites = await Promise.all(
          options.suite.map((suitePathLike) => loadEvalSuiteFromPath(suitePathLike))
        );
        const suiteNameCounts = new Map<string, number>();
        const suites = loadedSuites.map((entry) => {
          const preferred =
            entry.suite.metadata?.name?.trim() ||
            path.basename(entry.suitePath, path.extname(entry.suitePath)) ||
            'suite';
          const key = preferred.toLowerCase();
          const seen = suiteNameCounts.get(key) ?? 0;
          suiteNameCounts.set(key, seen + 1);
          const name = seen === 0 ? preferred : `${preferred}-${seen + 1}`;
          return { name, suite: entry.suite };
        });
        const objective = options.objective
          ? RetrievalTuneObjectiveSchema.parse(options.objective.trim().toLowerCase())
          : suites.length > 1
            ? 'worst_suite_recall'
            : 'macro';

        const ctxStore = new ContextStore({ rootDir: resolveStoreRoot(options.root) });
        const units = await ctxStore.list();
        const goalStore = new GoalStore(
          options.goalFile ? { registryPath: options.goalFile } : undefined
        );
        const goals = (await goalStore.list()).map(
          (goal): RetrievalEvalGoal => ({
            id: goal.id,
            statement: goal.statement,
            related_context: goal.related_context,
            status: goal.status
          })
        );

        const candidates = options.profileFile
          ? (await loadRetrievalProfilesDocument(options.profileFile)).profiles
          : undefined;
        const feedbackEvents = options.feedbackFile
          ? await readRetrievalFeedbackEvents({ filePath: options.feedbackFile })
          : undefined;

        const result = tuneRetrievalProfile({
          suites,
          units,
          goals,
          mode: mode as RetrievalEvalMode,
          topK,
          objective,
          ...(candidates ? { candidates } : {}),
          ...(feedbackEvents ? { feedbackEvents } : {})
        });

        const outPath = path.resolve(process.cwd(), options.out);
        await fs.mkdir(path.dirname(outPath), { recursive: true });
        await fs.writeFile(outPath, `${JSON.stringify(result, null, 2)}\n`, 'utf8');

        if (options.json) {
          process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
          return;
        }

        process.stdout.write(
          `Tuning complete: ${result.candidate_count} candidates, suites=${result.suite_count}, mode=${result.mode}, objective=${result.objective}, top-k=${result.top_k}\n`
        );
        if (result.suites.length > 0) {
          process.stdout.write(
            `Suites: ${result.suites.map((entry) => `${entry.name}(${entry.case_count})`).join(', ')}\n`
          );
        }
        process.stdout.write(
          `Best profile: ${result.best.name} (R@k=${result.best.score.recall_at_k.toFixed(3)}, MRR@k=${result.best.score.mrr_at_k.toFixed(3)}, P@k=${result.best.score.precision_at_k.toFixed(3)})\n`
        );
        if (result.best.worst_suite && result.best.worst_suite_recall !== undefined) {
          process.stdout.write(
            `Worst-suite recall: ${result.best.worst_suite_recall.toFixed(3)} (${result.best.worst_suite.name})\n`
          );
        }
        process.stdout.write(`Wrote ${path.relative(process.cwd(), outPath)}\n`);
        process.stdout.write('Recommended profile block:\n');
        process.stdout.write(`${result.recommended_profile_yaml}\n`);
      }
    );

  return cmd;
}
