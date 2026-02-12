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
  type ContextPackageExplanation,
  type ContextPackageGoal,
  precomputeRetrievalCorpusCaches,
  type RetrievalCorpusCaches,
  type RetrievalStrategy,
  type RetrievalWeights
} from '../context-engine/retrieval.js';
import {
  applyContextSuggestion,
  generateContextSuggestionBatch
} from '../context-engine/contextSuggestion.js';
import type { ContextSuggestionBatch } from '../context-engine/contextSuggestionSchema.js';
import {
  runContextDoctor as runContextDoctorEngine,
  type ContextDoctorReport
} from '../context-engine/contextDoctor.js';
import type { ParsedContextUnit } from '../context-engine/io.js';
import type { ContextUnit } from '../context-engine/contextUnitSchema.js';
import { ComponentStore } from '../component-registry/componentStore.js';
import { formatContextUnitAsYaml } from '../context-engine/serialize.js';
import { GoalStore } from '../goal-tracker/goalStore.js';
import { runGoalDoctor, type GoalDoctorReport } from '../goal-tracker/goalDoctor.js';
import {
  clearContextCachesForKey,
  getOrCreateRetrievalCorpusCache,
  getRetrievalCorpusCacheStatus,
  getSemsearchEmbeddingCacheStatus,
  resolveContextCacheKey,
  warmRetrievalCorpusCache,
  warmSemsearchEmbeddingCache,
  type RetrievalCorpusCacheStatus,
  type SemsearchEmbeddingCacheStatus
} from '../runtime/contextCache.js';
import {
  getContextIndexCacheStatus,
  warmContextIndexCache,
  type ContextIndexCacheStatus
} from '../runtime/contextIndexCache.js';
import {
  computeStoreFingerprints,
  loadStoreSnapshot,
  type FileFingerprint
} from '../runtime/storeCache.js';
import { resolveProjectLayout, type ProjectLayout } from '../runtime/projectLayout.js';
import {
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

export type ContextProviderOptions = {
  projectRoot?: string;
  contextRootDir?: string;
  goalsRegistryPath?: string;
  cache?: boolean;
};

export type BuildPackageOptions = {
  task?: string;
  goalIds?: string[];
  components?: string[];
  layer?: number;
  budgetChars?: number;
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

export class ContextProvider {
  private readonly projectRoot: string;
  private readonly contextRootDir: string;
  private readonly goalsRegistryPath: string;
  private readonly componentRegistryPath: string;
  private readonly cacheEnabledByDefault: boolean;
  private readonly hasContextRootOverride: boolean;
  private readonly hasGoalsRegistryOverride: boolean;
  private layoutPromise?: Promise<ProjectLayout>;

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
    const storeRoots: { context?: string; iterations?: string; registries?: string } = layout.manifest
      ?.stores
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

  private buildPackageFromState(options: {
    units: ParsedContextUnit[];
    goals: ContextPackageGoal[];
    components: string[];
    strategy?: RetrievalStrategy;
    componentCatalog?: Awaited<ReturnType<ComponentStore['list']>>;
    buildOptions?: BuildPackageOptions;
    retrievalCaches?: RetrievalCorpusCaches;
  }): ContextPackage {
    const task = options.buildOptions?.task?.trim();
    const packageOptions: Parameters<typeof buildContextPackage>[0] = {
      units: options.units,
      goals: options.goals,
      components: options.components,
      ...(options.strategy === 'adaptive-v1' && options.componentCatalog
        ? { componentCatalog: options.componentCatalog }
        : {})
    };
    if (task && task.length > 0) packageOptions.task = task;
    if (options.buildOptions?.layer !== undefined) packageOptions.layer = options.buildOptions.layer;
    if (options.buildOptions?.budgetChars !== undefined)
      packageOptions.budgetChars = options.buildOptions.budgetChars;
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

    return buildContextPackage(packageOptions);
  }

  async buildPackage(options?: BuildPackageOptions): Promise<ContextPackage> {
    const cacheEnabled = options?.cache ?? this.cacheEnabledByDefault;
    const components = options?.components?.map((c) => c.trim()).filter(Boolean) ?? [];
    const goalIds = options?.goalIds?.map((g) => g.trim()).filter(Boolean) ?? [];
    const strategy = options?.strategy;

    const useSnapshotPath = !this.hasContextRootOverride && !this.hasGoalsRegistryOverride;
    if (useSnapshotPath) {
      const layout = await this.resolveLayout();
      const snapshotResult = await loadStoreSnapshot({
        projectRoot: layout.projectRoot,
        ...(layout.manifest ? { storeRoots: layout.manifest.stores } : {})
      });
      const snapshot = snapshotResult.snapshot;
      const units = snapshot.payload.context_units;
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
        strategy === 'adaptive-v1' ? snapshot.payload.components : undefined;

      const retrievalCaches =
        cacheEnabled && snapshot.fingerprints.length > 0
          ? (
              await getOrCreateRetrievalCorpusCache({
                units,
                key: resolveContextCacheKey(snapshot.fingerprints),
                includeDeprecated: options?.includeDeprecated ?? false,
                projectRoot: layout.projectRoot
              })
            ).caches
          : undefined;

      return this.buildPackageFromState({
        units,
        goals: selectedGoals,
        components,
        ...(strategy ? { strategy } : {}),
        ...(componentCatalog ? { componentCatalog } : {}),
        ...(options ? { buildOptions: options } : {}),
        ...(retrievalCaches ? { retrievalCaches } : {})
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
    if (strategy === 'adaptive-v1') {
      try {
        componentCatalog = await new ComponentStore({
          registryPath: this.componentRegistryPath
        }).list();
      } catch {
        componentCatalog = [];
      }
    }

    return this.buildPackageFromState({
      units,
      goals: selectedGoals,
      components,
      ...(strategy ? { strategy } : {}),
      ...(componentCatalog ? { componentCatalog } : {}),
      ...(options ? { buildOptions: options } : {})
    });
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
    lines.push(
      `Budget: ${pkg.budget.used}/${pkg.budget.chars} chars (YAML), Units: ${pkg.units.length}${pkg.truncated ? ' (truncated)' : ''}`
    );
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

  async suggestContext(options?: SuggestContextOptions): Promise<ContextSuggestionBatch> {
    return generateContextSuggestionBatch({
      projectRoot: this.projectRoot,
      ...(options?.fromDiff !== undefined ? { fromDiff: options.fromDiff } : {}),
      ...(options?.since ? { since: options.since } : {}),
      ...(options?.components && options.components.length > 0
        ? { components: options.components }
        : {}),
      ...(options?.suggestionsDir ? { suggestionsDir: options.suggestionsDir } : {})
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

  async runContextDoctor(options?: RunContextDoctorOptions): Promise<ContextDoctorReport> {
    return runContextDoctorEngine({
      projectRoot: this.projectRoot,
      ...(options?.contextRootDir ? { contextRoot: options.contextRootDir } : {}),
      ...(options?.maxFindings !== undefined ? { maxFindings: options.maxFindings } : {})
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
      projectRoot: layout.projectRoot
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
        contextRoot: this.contextRootDir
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
        projectRoot: layout.projectRoot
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

  async getContextCacheStatus(options?: GetContextCacheStatusOptions): Promise<ContextCacheStatusResult> {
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
      projectRoot: layout.projectRoot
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
