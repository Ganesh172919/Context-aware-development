/**
 * `cad-sdk` — programmatic ContextOS retrieval.
 *
 * `ContextProvider` mirrors the core behavior of `cad ctx package`:
 * - loads context units from a project-local Context Store,
 * - selects goals (explicit goal ids, or active goals by default),
 * - calls `buildContextPackage()` to produce a budgeted selection,
 * - optionally formats the result as summary/ids/yaml text.
 *
 * This is intended for integrating ContextOS into agent runtimes without
 * shelling out to the CLI (while still reusing the same underlying logic).
 *
 * References:
 * - Retrieval algorithm: `src/context-engine/retrieval.ts`
 * - CLI surface: `src/cli/contextCommands.ts` (`cad ctx package`)
 * - SDK exports: `src/cad-sdk/index.ts`
 */
import path from 'node:path';
import process from 'node:process';
import { ContextStore } from '../context-engine/contextStore.js';
import {
  buildContextPackage,
  type HybridV2Settings,
  type ContextPackage,
  type ContextPackageCacheUsage,
  type ContextPackageExplanation,
  type ContextPackageGoal,
  precomputeRetrievalCorpusCaches,
  type RetrievalCorpusCaches,
  type RetrievalStrategy,
  type RetrievalWeights
} from '../context-engine/retrieval.js';
import { enrichContextPackageWithSupplementalSources } from '../context-engine/supplementalSources.js';
import { renderContextIndexMarkdown } from '../context-engine/indexRenderer.js';
import {
  applyContextSuggestion,
  generateContextSuggestionBatch
} from '../context-engine/contextSuggestion.js';
import type { ContextSuggestionBatch } from '../context-engine/contextSuggestionSchema.js';
import {
  runContextDoctor as runContextDoctorEngine,
  type ContextDoctorReport
} from '../context-engine/contextDoctor.js';
import {
  applyContextReviewMark,
  computeContextReview,
  type ContextReviewEntry,
  type ContextReviewSummary
} from '../context-engine/contextReview.js';
import {
  buildContextPortfolioReport,
  computeContextValueScores,
  type ContextPortfolioReport,
  type ContextValueScoreReport
} from '../context-engine/contextValue.js';
import type { ParsedContextUnit } from '../context-engine/io.js';
import type { ContextUnit } from '../context-engine/contextUnitSchema.js';
import type { ContextCompiledIndexUnit } from '../context-engine/indexRenderer.js';
import { ComponentStore } from '../component-registry/componentStore.js';
import { formatContextUnitAsYaml } from '../context-engine/serialize.js';
import { GoalStore } from '../goal-tracker/goalStore.js';
import { runGoalDoctor, type GoalDoctorReport } from '../goal-tracker/goalDoctor.js';
import {
  clearContextCachesForKey,
  getOrCreateRetrievalCorpusCache,
  getRetrievalCorpusCacheStatus,
  loadRetrievalCorpusCache,
  getSemsearchEmbeddingCacheStatus,
  resolveContextCacheKey,
  warmRetrievalCorpusCache,
  warmSemsearchEmbeddingCache,
  type RetrievalCorpusCacheStatus,
  type SemsearchEmbeddingCacheStatus
} from '../runtime/contextCache.js';
import {
  loadContextIndexCache,
  getContextIndexCacheStatus,
  warmContextIndexCache,
  type ContextIndexCacheStatus
} from '../runtime/contextIndexCache.js';
import {
  computeStoreFingerprints,
  loadStoreSnapshot,
  type FileFingerprint
} from '../runtime/storeCache.js';
import { resolveCachePolicy, type CachePolicy } from '../runtime/cachePolicy.js';
import { resolveCostProfile } from '../runtime/costPolicy.js';
import { resolveProjectLayout, type ProjectLayout } from '../runtime/projectLayout.js';
import {
  readRetrievalFeedbackEvents,
  recordRetrievalFeedback as recordRetrievalFeedbackEvent,
  type RetrievalFeedbackEvent,
  type RetrievalFeedbackInput
} from '../runtime/feedbackStore.js';
import {
  checkpointTaskSession as checkpointTaskSessionRecord,
  closeTaskSession as closeTaskSessionRecord,
  getTaskSession as getStoredTaskSession,
  recordProductivityEvent,
  startTaskSession as startTaskSessionRecord,
  toTaskSessionStrategy,
  type TaskSession
} from '../runtime/taskSession.js';
import { ContextGraph } from '@contextos/core-engine';
import fsSync from 'node:fs';
import {
  buildAgentRunTrace,
  type AgentOptimizationReport,
  type AgentRunTrace
} from '../agent/efficiency/index.js';
import { readRunOptimizationReport, readRunTrace } from '../agent/runStore.js';

export type ContextProviderOptions = {
  projectRoot?: string;
  contextRootDir?: string;
  goalsRegistryPath?: string;
  cache?: boolean;
  cachePolicy?: CachePolicy;
};

export type BuildPackageOptions = {
  task?: string;
  goalIds?: string[];
  components?: string[];
  layer?: number;
  budgetChars?: number;
  budgetTokens?: number;
  maxUnits?: number;
  includeDeprecated?: boolean;
  strategy?: RetrievalStrategy;
  hybridV2?: Partial<HybridV2Settings>;
  retrievalWeights?: Partial<RetrievalWeights>;
  diagnostics?: boolean;
  explain?: boolean;
  cache?: boolean;
};

export type BuildPackageTextOptions = BuildPackageOptions & {
  format?: 'summary' | 'ids' | 'yaml';
};

export type ExplainPackageOptions = BuildPackageOptions;

export type ProfileLocalRunOptions = BuildPackageOptions & {
  task: string;
  provider?: 'openai' | 'anthropic' | 'gemini' | 'ollama' | 'mock';
  model?: string;
  modelPreference?: 'balanced' | 'quality' | 'cost';
  costProfile?: string;
  budgetUsd?: number;
  validation?: string[];
};

export type SuggestContextOptions = {
  fromDiff?: boolean;
  since?: string;
  components?: string[];
  suggestionsDir?: string;
};

export type ApplySuggestionOptions = {
  suggestionsDir?: string;
  contextRootDir?: string;
  writeIndex?: boolean;
};

export type RecordRetrievalFeedbackOptions = {
  filePath?: string;
};

export type RunContextDoctorOptions = {
  contextRootDir?: string;
  maxFindings?: number;
  today?: string;
};

export type ListReviewDueOptions = {
  contextRootDir?: string;
  today?: string;
  includeDeprecated?: boolean;
  dueSoonWindowDays?: number;
  limit?: number;
};

export type ListReviewDueResult = {
  today: string;
  due_soon_window_days: number;
  summary: ContextReviewSummary;
  due_total: number;
  due: ContextReviewEntry[];
};

export type MarkReviewedOptions = {
  contextRootDir?: string;
  today?: string;
  state?: 'confirmed' | 'needs_confirmation';
  reviewIntervalDays?: number;
  dryRun?: boolean;
  writeIndex?: boolean;
};

export type MarkReviewedResult = {
  today: string;
  dry_run: boolean;
  updated_count: number;
  updated: Array<{
    id: string;
    previous: {
      reviewed: string;
      last_reviewed: string;
      state: string;
      review_interval_days: number;
    };
    next: {
      reviewed: string;
      last_reviewed: string;
      state: string;
      review_interval_days: number;
    };
  }>;
  index_regenerated: boolean;
};

export type ScoreContextOptions = {
  contextRootDir?: string;
  goalsRegistryPath?: string;
  feedbackFilePath?: string;
  today?: string;
  limit?: number;
};

export type ScoreContextResult = {
  today: string;
  total_units: number;
  feedback_events: number;
  active_goal_count: number;
  scored_total: number;
  scored_units: ContextValueScoreReport['scored_units'];
};

export type PortfolioReportOptions = {
  contextRootDir?: string;
  goalsRegistryPath?: string;
  feedbackFilePath?: string;
  today?: string;
  topN?: number;
};

export type WarmContextCachesOptions = {
  includeDeprecated?: boolean;
  index?: boolean;
  embeddings?: boolean;
  dims?: number;
};

export type WarmContextCachesResult = {
  key: string;
  retrieval: {
    cache_path: string;
    units_count: number;
    include_deprecated: boolean;
  };
  context_index?: {
    cache_path: string;
    units_count: number;
    include_deprecated: boolean;
  };
  semsearch?: {
    cache_path: string;
    dims: number;
    units_count: number;
    include_deprecated: boolean;
  };
};

export type GetContextCacheStatusOptions = {
  includeDeprecated?: boolean;
  dims?: number;
};

export type ContextCacheStatusResult = {
  key: string;
  retrieval: RetrievalCorpusCacheStatus;
  context_index: ContextIndexCacheStatus;
  semsearch: SemsearchEmbeddingCacheStatus;
};

export type ClearContextCachesResult = {
  key: string;
  removed: string[];
};

export type RunGoalDoctorOptions = {
  includeDeprecatedContext?: boolean;
  today?: string;
};

export type StartTaskSessionOptions = BuildPackageOptions & {
  task: string;
  notes?: string;
  sessionsDir?: string;
  analytics?: boolean;
  analyticsFile?: string;
  commandCount?: number;
};

export type StartTaskSessionResult = {
  session: TaskSession;
  contextPackage: ContextPackage;
};

export type CheckpointTaskSessionOptions = {
  id: string;
  fromDiff?: boolean;
  since?: string;
  components?: string[];
  suggestionsDir?: string;
  note?: string;
  sessionsDir?: string;
  analytics?: boolean;
  analyticsFile?: string;
  commandCount?: number;
};

export type CheckpointTaskSessionResult = {
  session: TaskSession;
  suggestions: ContextSuggestionBatch;
};

export type CloseTaskSessionOptions = {
  id: string;
  success: boolean;
  decisionIds?: string[];
  contextIds?: string[];
  notes?: string;
  sessionsDir?: string;
  analytics?: boolean;
  analyticsFile?: string;
  commandCount?: number;
};

export type CloseTaskSessionResult = {
  session: TaskSession;
};

function resolveFromRoot(projectRoot: string, p: string): string {
  return path.isAbsolute(p) ? p : path.resolve(projectRoot, p);
}

function toPosixPath(input: string): string {
  return input.replaceAll('\\', '/');
}

function parsePositiveInt(raw: unknown, fallback: number): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return Math.floor(raw);
  if (typeof raw !== 'string') return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return parsed;
}

function parsePositiveIntOrThrow(raw: unknown, label: string): number {
  const value =
    typeof raw === 'number' && Number.isFinite(raw)
      ? Math.floor(raw)
      : Number.parseInt(String(raw), 10);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`Invalid ${label} ${String(raw)}; expected a positive integer`);
  }
  return value;
}

function todayYyyyMmDd(): string {
  return new Date().toISOString().slice(0, 10);
}

function parseYyyyMmDdOrThrow(raw: string, label: string): string {
  const value = raw.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`Invalid ${label} ${raw}; expected YYYY-MM-DD`);
  }
  return value;
}

function toCacheReuseRatio(cache: Partial<ContextPackageCacheUsage> | undefined): number {
  if (!cache) return 0;
  const values = [cache.retrieval_corpus_cache_hit, cache.context_index_cache_hit].filter(
    (value) => value !== undefined
  );
  if (values.length === 0) return 0;
  const hits = values.filter((value) => value === true).length;
  return hits / values.length;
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

/**
 * @public
 * Core class for programmatically accessing ContextOS retrieval.
 */
export class ContextProvider {
  private readonly projectRoot: string;
  private readonly contextRootDir: string;
  private readonly goalsRegistryPath: string;
  private readonly componentRegistryPath: string;
  private readonly cacheEnabledByDefault: boolean;
  private readonly cachePolicy: CachePolicy;
  private readonly hasContextRootOverride: boolean;
  private readonly hasGoalsRegistryOverride: boolean;
  private layoutPromise?: Promise<ProjectLayout>;
  private contextGraph?: ContextGraph;
  private fsWatcher?: fsSync.FSWatcher | undefined;

  constructor(options?: ContextProviderOptions) {
    this.projectRoot = options?.projectRoot ? path.resolve(options.projectRoot) : process.cwd();
    this.hasContextRootOverride = options?.contextRootDir !== undefined;
    this.hasGoalsRegistryOverride = options?.goalsRegistryPath !== undefined;
    this.contextRootDir = resolveFromRoot(this.projectRoot, options?.contextRootDir ?? 'Context');
    this.goalsRegistryPath = resolveFromRoot(
      this.projectRoot,
      options?.goalsRegistryPath ?? 'agent-cognition-research/registries/goals_registry.md'
    );
    this.componentRegistryPath = resolveFromRoot(
      this.projectRoot,
      'agent-cognition-research/registries/component_registry.md'
    );
    this.cacheEnabledByDefault = options?.cache ?? true;
    this.cachePolicy = resolveCachePolicy(options?.cachePolicy);
  }

  private async resolveLayout(): Promise<ProjectLayout> {
    if (!this.layoutPromise) {
      const argv = ['node', 'cad', '--project-root', this.projectRoot];
      this.layoutPromise = resolveProjectLayout({
        cwd: this.projectRoot,
        argv,
        env: process.env
      });
    }
    return this.layoutPromise;
  }

  private buildFingerprintStoreRoots(layout: ProjectLayout): {
    context?: string;
    iterations?: string;
    registries?: string;
  } {
    const storeRoots: { context?: string; iterations?: string; registries?: string } = layout
      .manifest?.stores
      ? { ...layout.manifest.stores }
      : {};
    if (this.hasContextRootOverride) {
      const resolvedOverride = path.resolve(this.contextRootDir);
      const relativeOverride = path.relative(layout.projectRoot, resolvedOverride) || '.';
      storeRoots.context = relativeOverride;
    }
    return storeRoots;
  }

  private async computeContextCacheFingerprintKey(layout: ProjectLayout): Promise<{
    fingerprints: FileFingerprint[];
    key: string;
  }> {
    const fingerprints = await computeStoreFingerprints(
      layout.projectRoot,
      this.buildFingerprintStoreRoots(layout)
    );
    const key = resolveContextCacheKey(fingerprints);
    return { fingerprints, key };
  }

  private async writeContextIndex(contextRootDir: string): Promise<void> {
    const store = new ContextStore({ rootDir: contextRootDir });
    const units = await store.list();
    const markdown = renderContextIndexMarkdown(units, { rootDir: contextRootDir });
    await store.writeFile(path.join(contextRootDir, 'index.md'), markdown);
  }

  private buildPackageFromState(options: {
    units: ParsedContextUnit[];
    goals: ContextPackageGoal[];
    components: string[];
    strategy?: RetrievalStrategy;
    componentCatalog?: Awaited<ReturnType<ComponentStore['list']>>;
    buildOptions?: BuildPackageOptions;
    retrievalCaches?: RetrievalCorpusCaches;
    cacheMeta?: ContextPackageCacheUsage;
  }): ContextPackage {
    const task = options.buildOptions?.task?.trim();
    const packageOptions: Parameters<typeof buildContextPackage>[0] = {
      units: options.units,
      goals: options.goals,
      components: options.components,
      ...(options.strategy === 'adaptive-v1' || options.strategy === 'adaptive-v2'
        ? options.componentCatalog
          ? { componentCatalog: options.componentCatalog }
          : {}
        : {})
    };
    if (task && task.length > 0) packageOptions.task = task;
    if (options.buildOptions?.layer !== undefined)
      packageOptions.layer = options.buildOptions.layer;
    if (options.buildOptions?.budgetChars !== undefined)
      packageOptions.budgetChars = options.buildOptions.budgetChars;
    if (options.buildOptions?.budgetTokens !== undefined)
      packageOptions.budgetTokens = options.buildOptions.budgetTokens;
    if (options.buildOptions?.maxUnits !== undefined)
      packageOptions.maxUnits = options.buildOptions.maxUnits;
    if (options.buildOptions?.includeDeprecated !== undefined)
      packageOptions.includeDeprecated = options.buildOptions.includeDeprecated;
    if (options.buildOptions?.strategy !== undefined)
      packageOptions.strategy = options.buildOptions.strategy;
    if (options.buildOptions?.hybridV2 !== undefined)
      packageOptions.hybridV2 = options.buildOptions.hybridV2;
    if (options.buildOptions?.retrievalWeights !== undefined)
      packageOptions.weights = options.buildOptions.retrievalWeights;
    if (options.buildOptions?.diagnostics !== undefined)
      packageOptions.diagnostics = options.buildOptions.diagnostics;
    if (options.buildOptions?.explain !== undefined)
      packageOptions.explain = options.buildOptions.explain;

    const retrievalCaches =
      options.retrievalCaches ??
      precomputeRetrievalCorpusCaches(options.units, {
        ...(options.buildOptions?.includeDeprecated !== undefined
          ? { includeDeprecated: options.buildOptions.includeDeprecated }
          : {})
      });
    packageOptions.haystackCache = retrievalCaches.haystackCache;
    packageOptions.tokenDocumentFrequency = retrievalCaches.token_df;
    packageOptions.relatedGraph = retrievalCaches.related_graph;
    packageOptions.costCharsById = retrievalCaches.cost_chars_by_id;
    packageOptions.corpusIndex = retrievalCaches.index;

    const pkg = buildContextPackage(packageOptions);
    if (options.cacheMeta) {
      pkg.cache = {
        ...options.cacheMeta
      };
    }
    return pkg;
  }

  /**
   * @public
   * Build a context package prioritizing the most relevant context units for a given task.
   */
  async buildPackage(options?: BuildPackageOptions): Promise<ContextPackage> {
    const cacheEnabled = options?.cache ?? this.cacheEnabledByDefault;
    const components = options?.components?.map((c) => c.trim()).filter(Boolean) ?? [];
    const goalIds = options?.goalIds?.map((g) => g.trim()).filter(Boolean) ?? [];
    const strategy = options?.strategy;
    const includeDeprecated = options?.includeDeprecated ?? false;

    const useSnapshotPath = !this.hasContextRootOverride && !this.hasGoalsRegistryOverride;
    if (useSnapshotPath) {
      const layout = await this.resolveLayout();
      const snapshotResult = await loadStoreSnapshot({
        projectRoot: layout.projectRoot,
        cachePolicy: this.cachePolicy,
        ...(layout.manifest ? { storeRoots: layout.manifest.stores } : {})
      });
      const snapshot = snapshotResult.snapshot;
      let units = snapshot.payload.context_units;
      const goalsById = new Map(snapshot.payload.goals.map((goal) => [goal.id, goal]));
      const selectedGoals: ContextPackageGoal[] =
        goalIds.length > 0
          ? goalIds.map((goalId) => {
              const goal = goalsById.get(goalId);
              if (!goal) throw new Error(`Goal not found: ${goalId}`);
              return {
                id: goal.id,
                statement: goal.statement,
                related_context: goal.related_context
              };
            })
          : snapshot.payload.goals
              .filter((goal) => goal.status === 'active')
              .map((goal) => ({
                id: goal.id,
                statement: goal.statement,
                related_context: goal.related_context
              }));

      const componentCatalog =
        strategy === 'adaptive-v1' || strategy === 'adaptive-v2'
          ? snapshot.payload.components
          : undefined;

      let retrievalCaches: RetrievalCorpusCaches | undefined;
      let cacheMeta: ContextPackageCacheUsage = {
        cache_enabled: cacheEnabled,
        load_mode: 'snapshot',
        store_snapshot_cache_hit: snapshotResult.cacheHit
      };
      if (cacheEnabled && snapshot.fingerprint_key) {
        const [retrievalLoaded, indexLoaded] = await Promise.all([
          loadRetrievalCorpusCache({
            key: snapshot.fingerprint_key,
            includeDeprecated,
            projectRoot: layout.projectRoot
          }),
          loadContextIndexCache({
            key: snapshot.fingerprint_key,
            includeDeprecated,
            projectRoot: layout.projectRoot
          })
        ]);
        cacheMeta = {
          ...cacheMeta,
          retrieval_corpus_cache_hit: retrievalLoaded.cacheHit,
          context_index_cache_hit: indexLoaded.cacheHit
        };

        if (retrievalLoaded.cacheHit && indexLoaded.cacheHit) {
          retrievalCaches = retrievalLoaded.caches;
          units = indexLoaded.units.map((entry) => toParsedUnitFromCompiledIndex(entry));
        } else if (snapshot.fingerprints.length > 0) {
          retrievalCaches = (
            await getOrCreateRetrievalCorpusCache({
              units,
              key: snapshot.fingerprint_key,
              includeDeprecated,
              projectRoot: layout.projectRoot,
              cachePolicy: this.cachePolicy
            })
          ).caches;
        }
      }

      const pkg = this.buildPackageFromState({
        units,
        goals: selectedGoals,
        components,
        ...(strategy ? { strategy } : {}),
        ...(componentCatalog ? { componentCatalog } : {}),
        ...(options ? { buildOptions: options } : {}),
        ...(retrievalCaches ? { retrievalCaches } : {}),
        cacheMeta
      });
      return await enrichContextPackageWithSupplementalSources({
        projectRoot: layout.projectRoot,
        pkg
      });
    }

    const ctxStore = new ContextStore({ rootDir: this.contextRootDir });
    const units = await ctxStore.list();
    const goalStore = new GoalStore({ registryPath: this.goalsRegistryPath });
    const selectedGoals: ContextPackageGoal[] =
      goalIds.length > 0
        ? await Promise.all(
            goalIds.map(async (goalId) => {
              const goal = await goalStore.get(goalId);
              if (!goal) throw new Error(`Goal not found: ${goalId}`);
              return {
                id: goal.id,
                statement: goal.statement,
                related_context: goal.related_context
              };
            })
          )
        : (await goalStore.list())
            .filter((goal) => goal.status === 'active')
            .map((goal) => ({
              id: goal.id,
              statement: goal.statement,
              related_context: goal.related_context
            }));

    let componentCatalog: Awaited<ReturnType<ComponentStore['list']>> | undefined;
    if (strategy === 'adaptive-v1' || strategy === 'adaptive-v2') {
      try {
        componentCatalog = await new ComponentStore({
          registryPath: this.componentRegistryPath
        }).list();
      } catch {
        componentCatalog = [];
      }
    }

    const pkg = this.buildPackageFromState({
      units,
      goals: selectedGoals,
      components,
      ...(strategy ? { strategy } : {}),
      ...(componentCatalog ? { componentCatalog } : {}),
      ...(options ? { buildOptions: options } : {}),
      cacheMeta: {
        cache_enabled: cacheEnabled,
        load_mode: 'filesystem'
      }
    });
    return await enrichContextPackageWithSupplementalSources({
      projectRoot: this.projectRoot,
      pkg
    });
  }

  /**
   * Initialize and get the in-memory ContextGraph instance.
   */
  async getGraph(): Promise<ContextGraph> {
    if (!this.contextGraph) {
      this.contextGraph = new ContextGraph();
      const ctxStore = new ContextStore({ rootDir: this.contextRootDir });
      const units = await ctxStore.list();

      for (const unit of units) {
        this.contextGraph.upsertNode({
          id: unit.id,
          type: 'context',
          content: unit,
          title: unit.statement,
          tags: unit.tags || []
        });
      }
    }
    return this.contextGraph;
  }

  /**
   * Start an event-driven file watcher that keeps the ContextGraph in sync.
   * Fulfills Phase 1 real-time graph requirements.
   */
  async watch(
    onGraphUpdated?: (nodeId: string, action: 'upsert' | 'delete') => void
  ): Promise<void> {
    const graph = await this.getGraph();
    const ctxStore = new ContextStore({ rootDir: this.contextRootDir });

    // Naive file watcher for MVP event-driven synchronization
    this.fsWatcher = fsSync.watch(
      this.contextRootDir,
      { recursive: true },
      async (eventType, filename) => {
        if (filename && filename.endsWith('.md') && !filename.includes('index.md')) {
          try {
            // Quick sync: For now, re-upsert or re-eval the specific node
            const maybeId = filename.replace('.md', '').split('/').pop()?.split('\\').pop();
            if (maybeId && maybeId.startsWith('CTX-')) {
              const unit = await ctxStore.get(maybeId);
              if (unit) {
                graph.upsertNode({
                  id: unit.id,
                  type: 'context',
                  content: unit,
                  title: unit.statement,
                  tags: unit.tags || []
                });
                onGraphUpdated?.(unit.id, 'upsert');
              } else {
                graph.removeNode(maybeId);
                onGraphUpdated?.(maybeId, 'delete');
              }
            }
          } catch {
            // Ignore partial read errors during file writes
          }
        }
      }
    );
  }

  async closeWatcher(): Promise<void> {
    if (this.fsWatcher) {
      this.fsWatcher.close();
      this.fsWatcher = undefined;
    }
  }

  /**
   * @public
   * Build and return the typed CognitionGraph snapshot (JSON-serializable).
   * This is the canonical graph API — returns a pure data snapshot, not a class.
   *
   * The returned object includes graph structure, metrics, cache key, and
   * whether the result was served from cache.
   *
   * @see src/cognition/graph.ts for the CognitionGraph type
   */
  async getCognitionGraph(options?: { includeRuntime?: boolean }): Promise<{
    graph: import('../cognition/graph.js').CognitionGraph;
    metrics: import('../cognition/graph.js').CognitionGraphMetrics;
    key: string;
    cacheHit: boolean;
  }> {
    const { buildCognitionGraph, computeGraphMetrics } = await import('../cognition/graph.js');

    const layout = await this.resolveLayout();
    const { key } = await this.computeContextCacheFingerprintKey(layout);

    // Load all store data
    const ctxStore = new ContextStore({ rootDir: this.contextRootDir });
    const units = await ctxStore.list();
    const goalStore = new GoalStore({ registryPath: this.goalsRegistryPath });
    const goals = await goalStore.list();

    let components: Array<{
      id: string;
      status: string;
      dependencies: string[];
      related: string[];
    }> = [];
    try {
      const compStore = new ComponentStore({ registryPath: this.componentRegistryPath });
      const compList = await compStore.list();
      components = compList.map((c) => ({
        id: c.id,
        status: c.status ?? 'active',
        dependencies: c.relationships?.dependencies ?? [],
        related: c.relationships?.related ?? []
      }));
    } catch {
      // No component registry
    }

    const graph = buildCognitionGraph({
      context_units: units.map((u) => ({
        id: u.id,
        type: u.type,
        related: u.related ?? [],
        scope_components: u.scope?.components ?? []
      })),
      goals: goals.map((g) => ({
        id: g.id,
        status: g.status,
        related_context: g.related_context ?? []
      })),
      decisions: [],
      invariants: [],
      components,
      iterations: []
    });

    const metrics = computeGraphMetrics(graph);

    return { graph, metrics, key, cacheHit: false };
  }

  /**
   * @public
   * Watch store roots for changes and emit "snapshot changed" events.
   * Uses debouncing to batch rapid filesystem events.
   *
   * Returns a disposable to stop watching.
   */
  watchStores(
    onChange: (event: { changedRoots: string[]; snapshotKey: string; timestamp: string }) => void,
    options?: { debounceMs?: number }
  ): { dispose: () => void } {
    const debounceMs = options?.debounceMs ?? 300;
    const changedRoots = new Set<string>();
    let debounceTimer: ReturnType<typeof setTimeout> | undefined;

    const flush = async () => {
      if (changedRoots.size === 0) return;
      const roots = [...changedRoots];
      changedRoots.clear();

      try {
        const layout = await this.resolveLayout();
        const { key } = await this.computeContextCacheFingerprintKey(layout);
        onChange({
          changedRoots: roots,
          snapshotKey: key,
          timestamp: new Date().toISOString()
        });
      } catch {
        // Best effort
      }
    };

    const watcher = fsSync.watch(
      this.contextRootDir,
      { recursive: true },
      (_eventType, filename) => {
        if (filename && !filename.includes('index.md')) {
          changedRoots.add('Context');
          if (debounceTimer) clearTimeout(debounceTimer);
          debounceTimer = setTimeout(() => void flush(), debounceMs);
        }
      }
    );

    return {
      dispose: () => {
        watcher.close();
        if (debounceTimer) clearTimeout(debounceTimer);
      }
    };
  }

  async explainPackage(options?: ExplainPackageOptions): Promise<ContextPackageExplanation> {
    const pkg = await this.buildPackage({
      ...(options ?? {}),
      diagnostics: true,
      explain: true
    });
    if (!pkg.explanation) {
      throw new Error('Explanation payload was not generated');
    }
    return pkg.explanation;
  }

  async buildPackageText(options?: BuildPackageTextOptions): Promise<string> {
    const format = options?.format ?? 'summary';
    const pkg = await this.buildPackage(options);

    if (format === 'ids') {
      return `${pkg.units.map((u) => u.unit.id).join('\n')}\n`;
    }

    if (format === 'yaml') {
      const docs = pkg.units.map((u) => `---\n${formatContextUnitAsYaml(u.unit)}\n`).join('');
      return docs.length > 0 ? docs : '';
    }

    if (format !== 'summary') throw new Error(`Invalid format: ${String(format)}`);

    const lines: string[] = [];
    if (pkg.task) lines.push(`Task: ${pkg.task}`);
    if (pkg.goals.length > 0) lines.push(`Goals: ${pkg.goals.map((g) => g.id).join(', ')}`);
    if (pkg.components.length > 0) lines.push(`Components: ${pkg.components.join(', ')}`);
    const tokenBudget = pkg.budget.tokens;
    lines.push(
      `Budget: ${pkg.budget.used}/${pkg.budget.chars} chars (YAML), ${tokenBudget?.used ?? 0}/${tokenBudget?.requested ?? 0} tokens, Units: ${pkg.units.length}${pkg.truncated ? ' (truncated)' : ''}`
    );
    if (pkg.cache) {
      lines.push(
        `Cache: mode=${pkg.cache.load_mode}, enabled=${String(pkg.cache.cache_enabled)}, reuse=${(toCacheReuseRatio(pkg.cache) * 100).toFixed(0)}%`
      );
    }
    if (pkg.diagnostics) {
      const w = pkg.diagnostics.weights;
      lines.push(
        `Weights: core_type=${w.core_type}, core_applies=${w.core_applies}, goal=${w.goal}, component=${w.component}, task_token=${w.task_token}, related=${w.related}`
      );
    }
    lines.push('Return:');
    for (const entry of pkg.units) {
      const why = entry.why.length > 0 ? entry.why.join('; ') : 'matched';
      lines.push(`- ${entry.unit.id}: ${entry.summary} (${entry.unit.type}) - ${why}`);
      if (entry.score_breakdown && entry.score_breakdown.length > 0) {
        const breakdown = entry.score_breakdown
          .map((item) => `${item.reason}:${item.delta}`)
          .join(', ');
        lines.push(`  score=${entry.score} [${breakdown}]`);
      }
    }
    if (pkg.diagnostics) {
      lines.push('Excluded:');
      if (pkg.diagnostics.exclusions.length === 0) {
        lines.push('- none');
      } else {
        for (const item of pkg.diagnostics.exclusions) {
          lines.push(`- ${item.id}: ${item.reason}`);
        }
      }
    }
    return `${lines.join('\n')}\n`;
  }

  async profileLocalRun(options: ProfileLocalRunOptions): Promise<AgentRunTrace> {
    const task = options.task.trim();
    if (!task) throw new Error('Task must not be empty');

    const resolvedCostProfile = options.costProfile
      ? await resolveCostProfile(this.projectRoot, options.costProfile)
      : null;
    if (options.costProfile && !resolvedCostProfile) {
      throw new Error(`Unknown cost profile: ${options.costProfile}`);
    }

    const effectiveProvider = options.provider ?? resolvedCostProfile?.profile.provider;
    const effectiveModelPreference =
      options.modelPreference ?? resolvedCostProfile?.profile.model_preference;
    const effectiveBudgetTokens =
      options.budgetTokens ?? resolvedCostProfile?.profile.budget_tokens;
    const effectiveBudgetUsd = options.budgetUsd ?? resolvedCostProfile?.profile.budget_usd;
    const effectiveMaxUnits = options.maxUnits ?? resolvedCostProfile?.profile.max_context_units;

    const contextPackage = await this.buildPackage({
      task,
      ...(effectiveBudgetTokens !== undefined ? { budgetTokens: effectiveBudgetTokens } : {}),
      ...(effectiveBudgetTokens === undefined && options.budgetChars !== undefined
        ? { budgetChars: options.budgetChars }
        : {}),
      ...(effectiveMaxUnits !== undefined ? { maxUnits: effectiveMaxUnits } : {}),
      ...(options.goalIds ? { goalIds: options.goalIds } : {}),
      ...(options.components ? { components: options.components } : {}),
      ...(options.layer !== undefined ? { layer: options.layer } : {}),
      ...(options.includeDeprecated !== undefined
        ? { includeDeprecated: options.includeDeprecated }
        : {}),
      ...(options.strategy ? { strategy: options.strategy } : {}),
      ...(options.hybridV2 ? { hybridV2: options.hybridV2 } : {}),
      ...(options.retrievalWeights ? { retrievalWeights: options.retrievalWeights } : {}),
      ...(options.cache !== undefined ? { cache: options.cache } : {}),
      diagnostics: true,
      explain: true
    });

    return buildAgentRunTrace({
      mode: 'profile',
      requirement: task,
      contextPackage,
      strategy: contextPackage.strategy,
      ...(effectiveProvider ? { provider: effectiveProvider } : {}),
      ...(options.model ? { model: options.model } : {}),
      ...(effectiveModelPreference ? { modelPreference: effectiveModelPreference } : {}),
      ...(effectiveBudgetTokens !== undefined ? { budgetTokens: effectiveBudgetTokens } : {}),
      ...(effectiveBudgetUsd !== undefined ? { budgetUsd: effectiveBudgetUsd } : {}),
      ...(effectiveMaxUnits !== undefined ? { maxContextUnits: effectiveMaxUnits } : {}),
      ...(options.validation ? { validationCommands: options.validation } : {}),
      subagentCount: 0,
      importSource: 'contextos-profile',
      ...(contextPackage.cache
        ? {
            cache: {
              cache_enabled: contextPackage.cache.cache_enabled,
              retrieval_corpus_hit: contextPackage.cache.retrieval_corpus_cache_hit ?? null,
              context_index_hit: contextPackage.cache.context_index_cache_hit ?? null,
              reuse_ratio: toCacheReuseRatio(contextPackage.cache)
            }
          }
        : {})
    });
  }

  async suggestContext(options?: SuggestContextOptions): Promise<ContextSuggestionBatch> {
    const activeGoalRelatedContext = await new GoalStore({ registryPath: this.goalsRegistryPath })
      .list()
      .then((goals) =>
        [
          ...new Set(
            goals.filter((goal) => goal.status === 'active').flatMap((goal) => goal.related_context)
          )
        ]
          .filter((id) => id.trim().length > 0)
          .sort((left, right) => left.localeCompare(right))
      )
      .catch(() => []);

    return generateContextSuggestionBatch({
      projectRoot: this.projectRoot,
      ...(options?.fromDiff !== undefined ? { fromDiff: options.fromDiff } : {}),
      ...(options?.since ? { since: options.since } : {}),
      ...(options?.components && options.components.length > 0
        ? { components: options.components }
        : {}),
      ...(options?.suggestionsDir ? { suggestionsDir: options.suggestionsDir } : {}),
      activeGoalRelatedContext
    });
  }

  async applySuggestion(id: string, options?: ApplySuggestionOptions): Promise<ContextUnit> {
    const result = await applyContextSuggestion({
      id,
      projectRoot: this.projectRoot,
      ...(options?.suggestionsDir ? { suggestionsDir: options.suggestionsDir } : {}),
      ...(options?.contextRootDir ? { contextRoot: options.contextRootDir } : {}),
      ...(options?.writeIndex !== undefined ? { writeIndex: options.writeIndex } : {})
    });
    return result.applied;
  }

  async recordRetrievalFeedback(
    input: RetrievalFeedbackInput,
    options?: RecordRetrievalFeedbackOptions
  ): Promise<RetrievalFeedbackEvent> {
    return recordRetrievalFeedbackEvent(input, {
      projectRoot: this.projectRoot,
      ...(options?.filePath ? { filePath: options.filePath } : {})
    });
  }

  async getRunTrace(runId: string): Promise<AgentRunTrace | null> {
    return readRunTrace(this.projectRoot, runId.trim());
  }

  async getOptimizationReport(runId: string): Promise<AgentOptimizationReport | null> {
    return readRunOptimizationReport(this.projectRoot, runId.trim());
  }

  async runContextDoctor(options?: RunContextDoctorOptions): Promise<ContextDoctorReport> {
    return runContextDoctorEngine({
      projectRoot: this.projectRoot,
      ...(options?.contextRootDir ? { contextRoot: options.contextRootDir } : {}),
      ...(options?.maxFindings !== undefined ? { maxFindings: options.maxFindings } : {}),
      ...(options?.today ? { today: parseYyyyMmDdOrThrow(options.today, 'today') } : {})
    });
  }

  async listReviewDue(options?: ListReviewDueOptions): Promise<ListReviewDueResult> {
    const contextRootDir = options?.contextRootDir
      ? resolveFromRoot(this.projectRoot, options.contextRootDir)
      : this.contextRootDir;
    const store = new ContextStore({ rootDir: contextRootDir });
    const units = await store.list();
    const today = options?.today ? parseYyyyMmDdOrThrow(options.today, 'today') : todayYyyyMmDd();
    const report = computeContextReview(units, {
      today,
      includeDeprecated: options?.includeDeprecated ?? false,
      ...(options?.dueSoonWindowDays !== undefined
        ? { dueSoonWindowDays: options.dueSoonWindowDays }
        : {})
    });
    const limit =
      options?.limit !== undefined ? parsePositiveIntOrThrow(options.limit, 'limit') : undefined;
    const due = limit ? report.due.slice(0, limit) : report.due;
    return {
      today: report.today,
      due_soon_window_days: report.due_soon_window_days,
      summary: report.summary,
      due_total: report.due.length,
      due
    };
  }

  async markReviewed(ids: string[], options?: MarkReviewedOptions): Promise<MarkReviewedResult> {
    const uniqueIds = [...new Set(ids.map((id) => id.trim()).filter(Boolean))].sort((a, b) =>
      a.localeCompare(b)
    );
    if (uniqueIds.length === 0) {
      throw new Error('At least one context id is required');
    }
    const contextRootDir = options?.contextRootDir
      ? resolveFromRoot(this.projectRoot, options.contextRootDir)
      : this.contextRootDir;
    const today = options?.today ? parseYyyyMmDdOrThrow(options.today, 'today') : todayYyyyMmDd();

    const store = new ContextStore({ rootDir: contextRootDir });
    const units = await store.list();
    const unitById = new Map(units.map((unit) => [unit.id, unit]));
    const missingIds = uniqueIds.filter((id) => !unitById.has(id));
    if (missingIds.length > 0) {
      throw new Error(`Context ids not found: ${missingIds.join(', ')}`);
    }

    const planned = uniqueIds.map((id) => {
      const current = unitById.get(id);
      if (!current) throw new Error(`Context id not found after preflight: ${id}`);
      const draft = applyContextReviewMark(current, today, {
        ...(options?.state ? { state: options.state } : {}),
        ...(options?.reviewIntervalDays !== undefined
          ? { reviewIntervalDays: options.reviewIntervalDays }
          : {})
      });
      return {
        id,
        previous: {
          reviewed: current.validity.reviewed,
          last_reviewed: current.last_reviewed,
          state: current.validity.state,
          review_interval_days: current.validity.review_interval_days
        },
        next: {
          reviewed: draft.validity.reviewed,
          last_reviewed: draft.last_reviewed,
          state: draft.validity.state,
          review_interval_days: draft.validity.review_interval_days
        },
        draft
      };
    });

    const dryRun = options?.dryRun ?? false;
    const writeIndex = options?.writeIndex ?? true;
    if (!dryRun) {
      for (const item of planned) {
        await store.update(item.id, item.draft);
      }
      if (writeIndex) {
        await this.writeContextIndex(contextRootDir);
      }
    }

    return {
      today,
      dry_run: dryRun,
      updated_count: planned.length,
      updated: planned.map((item) => ({
        id: item.id,
        previous: item.previous,
        next: item.next
      })),
      index_regenerated: dryRun ? false : writeIndex
    };
  }

  async scoreContext(options?: ScoreContextOptions): Promise<ScoreContextResult> {
    const contextRootDir = options?.contextRootDir
      ? resolveFromRoot(this.projectRoot, options.contextRootDir)
      : this.contextRootDir;
    const goalsRegistryPath = options?.goalsRegistryPath
      ? resolveFromRoot(this.projectRoot, options.goalsRegistryPath)
      : this.goalsRegistryPath;
    const today = options?.today ? parseYyyyMmDdOrThrow(options.today, 'today') : todayYyyyMmDd();
    const limit =
      options?.limit !== undefined ? parsePositiveIntOrThrow(options.limit, 'limit') : 20;

    const [units, feedbackEvents] = await Promise.all([
      new ContextStore({ rootDir: contextRootDir }).list(),
      readRetrievalFeedbackEvents({
        projectRoot: this.projectRoot,
        ...(options?.feedbackFilePath ? { filePath: options.feedbackFilePath } : {})
      }).catch(() => [])
    ]);
    let goals: Awaited<ReturnType<GoalStore['list']>> = [];
    try {
      goals = await new GoalStore({ registryPath: goalsRegistryPath }).list();
    } catch {
      goals = [];
    }
    const activeGoals = goals
      .filter((goal) => goal.status === 'active')
      .map((goal) => ({ id: goal.id, related_context: goal.related_context }));

    const report = computeContextValueScores({
      units,
      feedbackEvents,
      activeGoals,
      today
    });

    return {
      today: report.today,
      total_units: report.total_units,
      feedback_events: report.feedback_events,
      active_goal_count: report.active_goal_count,
      scored_total: report.scored_units.length,
      scored_units: report.scored_units.slice(0, limit)
    };
  }

  async portfolioReport(options?: PortfolioReportOptions): Promise<ContextPortfolioReport> {
    const contextRootDir = options?.contextRootDir
      ? resolveFromRoot(this.projectRoot, options.contextRootDir)
      : this.contextRootDir;
    const goalsRegistryPath = options?.goalsRegistryPath
      ? resolveFromRoot(this.projectRoot, options.goalsRegistryPath)
      : this.goalsRegistryPath;
    const today = options?.today ? parseYyyyMmDdOrThrow(options.today, 'today') : todayYyyyMmDd();
    const topN = options?.topN !== undefined ? parsePositiveIntOrThrow(options.topN, 'topN') : 10;

    const [units, feedbackEvents] = await Promise.all([
      new ContextStore({ rootDir: contextRootDir }).list(),
      readRetrievalFeedbackEvents({
        projectRoot: this.projectRoot,
        ...(options?.feedbackFilePath ? { filePath: options.feedbackFilePath } : {})
      }).catch(() => [])
    ]);
    let goals: Awaited<ReturnType<GoalStore['list']>> = [];
    try {
      goals = await new GoalStore({ registryPath: goalsRegistryPath }).list();
    } catch {
      goals = [];
    }
    const activeGoals = goals
      .filter((goal) => goal.status === 'active')
      .map((goal) => ({ id: goal.id, related_context: goal.related_context }));

    return buildContextPortfolioReport({
      units,
      feedbackEvents,
      activeGoals,
      today,
      topN
    });
  }

  async startTaskSession(options: StartTaskSessionOptions): Promise<StartTaskSessionResult> {
    const task = options.task.trim();
    if (!task) throw new Error('Task must not be empty');

    const contextPackage = await this.buildPackage({
      ...options,
      task,
      diagnostics: true,
      explain: true
    });

    const session = await startTaskSessionRecord(
      {
        task,
        strategy: toTaskSessionStrategy(contextPackage.strategy),
        active_goal_ids: contextPackage.goals.map((goal) => goal.id),
        context_package_ids: contextPackage.units.map((entry) => entry.unit.id),
        ...(options.notes ? { notes: options.notes } : {})
      },
      {
        projectRoot: this.projectRoot,
        ...(options.sessionsDir ? { sessionsDir: options.sessionsDir } : {})
      }
    );

    await recordProductivityEvent(
      {
        type: 'task_start',
        session_id: session.id,
        task,
        command_count: options.commandCount ?? 1,
        metadata: {
          strategy: contextPackage.strategy,
          package_units: contextPackage.units.length
        }
      },
      {
        projectRoot: this.projectRoot,
        enabled: options.analytics ?? false,
        ...(options.analyticsFile ? { filePath: options.analyticsFile } : {})
      }
    );

    return { session, contextPackage };
  }

  async checkpointTaskSession(
    options: CheckpointTaskSessionOptions
  ): Promise<CheckpointTaskSessionResult> {
    const session = await getStoredTaskSession({
      id: options.id,
      projectRoot: this.projectRoot,
      ...(options.sessionsDir ? { sessionsDir: options.sessionsDir } : {})
    });
    if (!session) throw new Error(`Task session not found: ${options.id}`);
    if (session.status !== 'in_progress') {
      throw new Error(`Task session ${session.id} is already ${session.status}`);
    }

    const suggestOptions: SuggestContextOptions = {};
    if (options.fromDiff !== undefined) suggestOptions.fromDiff = options.fromDiff;
    if (options.since !== undefined) suggestOptions.since = options.since;
    if (options.components !== undefined) suggestOptions.components = options.components;
    if (options.suggestionsDir !== undefined)
      suggestOptions.suggestionsDir = options.suggestionsDir;

    const suggestions = await this.suggestContext(suggestOptions);

    const nextSession = await checkpointTaskSessionRecord(
      {
        id: session.id,
        suggestion_ids: suggestions.suggestions.map((item) => item.id),
        ...(options.note ? { note: options.note } : {})
      },
      {
        projectRoot: this.projectRoot,
        ...(options.sessionsDir ? { sessionsDir: options.sessionsDir } : {})
      }
    );

    await recordProductivityEvent(
      {
        type: 'task_checkpoint',
        session_id: nextSession.id,
        task: nextSession.task,
        command_count: options.commandCount ?? 1,
        metadata: {
          suggestion_count: suggestions.suggestions.length,
          checkpoint_count: nextSession.checkpoint_history.length
        }
      },
      {
        projectRoot: this.projectRoot,
        enabled: options.analytics ?? false,
        ...(options.analyticsFile ? { filePath: options.analyticsFile } : {})
      }
    );

    return {
      session: nextSession,
      suggestions
    };
  }

  async closeTaskSession(options: CloseTaskSessionOptions): Promise<CloseTaskSessionResult> {
    const session = await getStoredTaskSession({
      id: options.id,
      projectRoot: this.projectRoot,
      ...(options.sessionsDir ? { sessionsDir: options.sessionsDir } : {})
    });
    if (!session) throw new Error(`Task session not found: ${options.id}`);
    if (session.status !== 'in_progress') {
      throw new Error(`Task session ${session.id} is already ${session.status}`);
    }

    const nextSession = await closeTaskSessionRecord(
      {
        id: session.id,
        success: options.success,
        ...(options.decisionIds ? { decision_ids: options.decisionIds } : {}),
        ...(options.contextIds ? { context_ids: options.contextIds } : {}),
        ...(options.notes ? { notes: options.notes } : {})
      },
      {
        projectRoot: this.projectRoot,
        ...(options.sessionsDir ? { sessionsDir: options.sessionsDir } : {})
      }
    );

    await recordProductivityEvent(
      {
        type: 'task_close',
        session_id: nextSession.id,
        task: nextSession.task,
        command_count: options.commandCount ?? 1,
        metadata: {
          success: options.success,
          decisions: nextSession.decision_ids.length,
          context_updates: nextSession.context_ids.length
        }
      },
      {
        projectRoot: this.projectRoot,
        enabled: options.analytics ?? false,
        ...(options.analyticsFile ? { filePath: options.analyticsFile } : {})
      }
    );

    return { session: nextSession };
  }

  async warmContextCaches(options?: WarmContextCachesOptions): Promise<WarmContextCachesResult> {
    const layout = await this.resolveLayout();
    const includeDeprecated = options?.includeDeprecated ?? false;
    const dims = parsePositiveInt(options?.dims, 512);

    const [units, fingerprinted] = await Promise.all([
      new ContextStore({ rootDir: this.contextRootDir }).list(),
      this.computeContextCacheFingerprintKey(layout)
    ]);

    const retrieval = await warmRetrievalCorpusCache({
      units,
      fingerprints: fingerprinted.fingerprints,
      includeDeprecated,
      projectRoot: layout.projectRoot,
      cachePolicy: this.cachePolicy
    });

    let contextIndex:
      | {
          key: string;
          cachePath: string;
          units_count: number;
          include_deprecated: boolean;
        }
      | undefined;
    if (options?.index) {
      contextIndex = await warmContextIndexCache({
        units,
        fingerprints: fingerprinted.fingerprints,
        includeDeprecated,
        projectRoot: layout.projectRoot,
        contextRoot: this.contextRootDir,
        cachePolicy: this.cachePolicy
      });
    }

    let semsearch:
      | {
          key: string;
          cachePath: string;
          dims: number;
          units_count: number;
          include_deprecated: boolean;
        }
      | undefined;
    if (options?.embeddings) {
      semsearch = await warmSemsearchEmbeddingCache({
        units,
        fingerprints: fingerprinted.fingerprints,
        dims,
        includeDeprecated,
        projectRoot: layout.projectRoot,
        cachePolicy: this.cachePolicy
      });
    }

    return {
      key: retrieval.key,
      retrieval: {
        cache_path: toPosixPath(path.relative(layout.projectRoot, retrieval.cachePath)),
        units_count: retrieval.units_count,
        include_deprecated: retrieval.include_deprecated
      },
      ...(contextIndex
        ? {
            context_index: {
              cache_path: toPosixPath(path.relative(layout.projectRoot, contextIndex.cachePath)),
              units_count: contextIndex.units_count,
              include_deprecated: contextIndex.include_deprecated
            }
          }
        : {}),
      ...(semsearch
        ? {
            semsearch: {
              cache_path: toPosixPath(path.relative(layout.projectRoot, semsearch.cachePath)),
              dims: semsearch.dims,
              units_count: semsearch.units_count,
              include_deprecated: semsearch.include_deprecated
            }
          }
        : {})
    };
  }

  async getContextCacheStatus(
    options?: GetContextCacheStatusOptions
  ): Promise<ContextCacheStatusResult> {
    const layout = await this.resolveLayout();
    const includeDeprecated = options?.includeDeprecated ?? false;
    const dims = parsePositiveInt(options?.dims, 512);
    const fingerprinted = await this.computeContextCacheFingerprintKey(layout);

    const [retrieval, contextIndex, semsearch] = await Promise.all([
      getRetrievalCorpusCacheStatus({
        key: fingerprinted.key,
        includeDeprecated,
        projectRoot: layout.projectRoot
      }),
      getContextIndexCacheStatus({
        key: fingerprinted.key,
        includeDeprecated,
        projectRoot: layout.projectRoot
      }),
      getSemsearchEmbeddingCacheStatus({
        key: fingerprinted.key,
        dims,
        includeDeprecated,
        projectRoot: layout.projectRoot
      })
    ]);

    return {
      key: fingerprinted.key,
      retrieval,
      context_index: contextIndex,
      semsearch
    };
  }

  async clearContextCaches(): Promise<ClearContextCachesResult> {
    const layout = await this.resolveLayout();
    const fingerprinted = await this.computeContextCacheFingerprintKey(layout);
    const removed = await clearContextCachesForKey({
      key: fingerprinted.key,
      projectRoot: layout.projectRoot,
      cachePolicy: this.cachePolicy
    });
    return {
      key: fingerprinted.key,
      removed
    };
  }

  async runGoalDoctor(options?: RunGoalDoctorOptions): Promise<GoalDoctorReport> {
    const [goals, contextUnits] = await Promise.all([
      new GoalStore({ registryPath: this.goalsRegistryPath }).list(),
      new ContextStore({ rootDir: this.contextRootDir }).list()
    ]);
    return runGoalDoctor({
      goals,
      context_units: contextUnits,
      ...(options?.includeDeprecatedContext !== undefined
        ? { includeDeprecatedContext: options.includeDeprecatedContext }
        : {}),
      ...(options?.today ? { today: options.today } : {})
    });
  }
}
