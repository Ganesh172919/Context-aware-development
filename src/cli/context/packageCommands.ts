import type { Command } from 'commander';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { ComponentStore } from '../../component-registry/componentStore.js';
import { fitAcceptanceModel, type AcceptanceModel } from '../../cognition/acceptanceModel.js';
import {
  toAcceptanceFeedbackEvents,
  toAcceptanceModelUnits
} from '../../cognition/kernel.js';
import type { ParsedContextUnit } from '../../context-engine/io.js';
import { materializeContextUnitsById } from '../../context-engine/contextMaterializer.js';
import { formatContextUnitAsYaml } from '../../context-engine/serialize.js';
import {
  buildContextPackagePlan,
  DEFAULT_RETRIEVAL_DEFAULTS,
  materializeContextPackageFromPlan,
  precomputeRetrievalCorpusCaches,
  type HybridV2Settings,
  type ContextPackageGoal,
  type ContextPackagePlan,
  type RetrievalStrategy,
  type RetrievalWeights
} from '../../context-engine/retrieval.js';
import { enrichContextPackageWithSupplementalSources } from '../../context-engine/supplementalSources.js';
import {
  profileWeightsToRetrievalWeights,
  type RetrievalProfile
} from '../../context-engine/retrievalProfileSchema.js';
import { GoalStore } from '../../goal-tracker/goalStore.js';
import {
  computeFeedbackFileFingerprint,
  getOrCreateAcceptanceModelCache,
  resolveAcceptanceModelCacheKey
} from '../../runtime/acceptanceModelCache.js';
import {
  getOrCreateRetrievalCorpusCache,
  getRetrievalCorpusCacheStatus,
  loadRetrievalCorpusCache
} from '../../runtime/contextCache.js';
import { getContextIndexCacheStatus, warmContextIndexCache } from '../../runtime/contextIndexCache.js';
import { readRetrievalFeedbackEvents } from '../../runtime/feedbackStore.js';
import { resolveCachePolicy } from '../../runtime/cachePolicy.js';
import type { StoreSnapshot } from '../../runtime/storeCache.js';
import { resolveProjectLayout, resolvePathFromProjectRoot } from '../../runtime/projectLayout.js';
import { atomicWriteFile } from '../../shared/atomicWrite.js';
import { parseContextLoadMode, type ContextLoadMode } from '../loadMode.js';
import {
  computeContextCacheFingerprintKey,
  loadContextIndexEntriesOrThrow,
  loadContextRuntimeWithLayout,
  parseFloatOrThrow,
  parsePositiveIntOrThrow,
  parseRetrievalStrategyOrThrow,
  requireRetrievalProfile,
  resolveStoreRoot,
  toParsedUnitFromCompiledIndex,
  wasFlagProvided
} from './common.js';

type FeedbackModelMeta = {
  requested: boolean;
  feedback_file: string;
  min_events: number;
  events: number;
  applied: boolean;
  requested_strategy: RetrievalStrategy;
  effective_strategy: RetrievalStrategy;
  model_file?: string;
  cache_key?: string;
  cache_hit?: boolean;
  fallback_reason?: string;
};

function toPosixRelative(projectRoot: string, absolutePath: string): string {
  return path.relative(projectRoot, absolutePath).replaceAll('\\', '/');
}

async function writeAcceptanceModelArtifact(options: {
  projectRoot: string;
  key: string;
  feedbackFile: string;
  feedbackEvents: number;
  model: AcceptanceModel;
}): Promise<string> {
  const outPath = path.resolve(
    options.projectRoot,
    '.cad',
    'models',
    `acceptance-model.${options.key}.json`
  );
  const payload = {
    version: 'acceptance-model-artifact.v1',
    generated_at: new Date().toISOString(),
    fingerprint_key: options.key,
    inputs_sha256: options.model.inputs_sha256,
    tool_version: process.env.npm_package_version ?? '0.0.0',
    feedback: {
      file: toPosixRelative(options.projectRoot, options.feedbackFile),
      events: options.feedbackEvents
    },
    model: options.model
  };
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await atomicWriteFile(outPath, `${JSON.stringify(payload, null, 2)}\n`, { encoding: 'utf8' });
  return toPosixRelative(options.projectRoot, outPath);
}

async function resolveAcceptanceModelForAdaptiveV2(options: {
  strategy: RetrievalStrategy;
  feedbackEvents: Awaited<ReturnType<typeof readRetrievalFeedbackEvents>>;
  feedbackMinEvents: number;
  units: ParsedContextUnit[];
  storeFingerprintKey: string | undefined;
  projectRoot: string;
  feedbackFile: string;
  feedbackModelMeta: FeedbackModelMeta;
}): Promise<AcceptanceModel | undefined> {
  if (options.strategy !== 'adaptive-v2') return undefined;
  if (options.feedbackEvents.length < options.feedbackMinEvents) return undefined;

  if (options.storeFingerprintKey) {
    const feedbackFingerprint = await computeFeedbackFileFingerprint({
      projectRoot: options.projectRoot,
      filePath: options.feedbackFile
    });
    const modelKey = resolveAcceptanceModelCacheKey({
      store_fingerprint_key: options.storeFingerprintKey,
      feedback_fingerprint: feedbackFingerprint,
      feedback_min_events: options.feedbackMinEvents
    });
    const cached = await getOrCreateAcceptanceModelCache({
      key: modelKey,
      events: toAcceptanceFeedbackEvents(options.feedbackEvents),
      units: toAcceptanceModelUnits(options.units),
      projectRoot: options.projectRoot
    });
    options.feedbackModelMeta.cache_key = modelKey;
    options.feedbackModelMeta.cache_hit = cached.cacheHit;
    options.feedbackModelMeta.applied = true;
    options.feedbackModelMeta.effective_strategy = 'adaptive-v2';
    try {
      options.feedbackModelMeta.model_file = await writeAcceptanceModelArtifact({
        projectRoot: options.projectRoot,
        key: modelKey,
        feedbackFile: options.feedbackFile,
        feedbackEvents: options.feedbackEvents.length,
        model: cached.model
      });
    } catch {
      // Non-fatal: retrieval can proceed with in-memory model.
    }
    return cached.model;
  }

  const model = fitAcceptanceModel(
    toAcceptanceFeedbackEvents(options.feedbackEvents),
    toAcceptanceModelUnits(options.units)
  );
  options.feedbackModelMeta.applied = true;
  options.feedbackModelMeta.effective_strategy = 'adaptive-v2';
  try {
    options.feedbackModelMeta.model_file = await writeAcceptanceModelArtifact({
      projectRoot: options.projectRoot,
      key: model.inputs_sha256.slice(0, 16),
      feedbackFile: options.feedbackFile,
      feedbackEvents: options.feedbackEvents.length,
      model
    });
  } catch {
    // Non-fatal: retrieval can proceed with in-memory model.
  }
  return model;
}

export function registerContextPackageCommands(cmd: Command): void {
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
    .option('--budget-tokens <n>', 'Token budget (takes precedence over --budget)')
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
      'Retrieval strategy: legacy|hybrid-v2|adaptive-v1|adaptive-v2',
      DEFAULT_RETRIEVAL_DEFAULTS.strategy
    )
    .option(
      '--feedback-file <path>',
      'Feedback JSONL path for adaptive-v2 priors (default: .cad/feedback/events.jsonl)'
    )
    .option(
      '--feedback-min-events <n>',
      'Minimum feedback events required for adaptive-v2 before fallback to hybrid-v2',
      '10'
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
    .option('--load-mode <mode>', 'Context load mode: full|index|auto', 'auto')
    .option('--no-cache', 'Disable persistent cache lookup for this run')
    .option(
      '--cache-policy <policy>',
      'Cache policy: read-write|read-only (default: CAD_CACHE_POLICY or read-write)'
    )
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
          budgetTokens?: string;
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
          feedbackFile?: string;
          feedbackMinEvents: string;
          hybridLexicalRarity?: string;
          hybridRelatedProximity?: string;
          includeDeprecated?: boolean;
          diagnostics?: boolean;
          explain?: boolean;
          format: string;
          root?: string;
          loadMode: string;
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
          if (!profile.package) {
            throw new Error(`Profile ${profile.name} does not define package settings`);
          }
        }

        const includeDeprecated = options.includeDeprecated ?? profile?.package?.include_deprecated ?? false;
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
            const [retrievalStatus, indexStatus] = await Promise.all([
              getRetrievalCorpusCacheStatus({
                key: fingerprinted.key,
                includeDeprecated,
                projectRoot: layout.projectRoot
              }),
              getContextIndexCacheStatus({
                key: fingerprinted.key,
                includeDeprecated,
                projectRoot: layout.projectRoot
              })
            ]);
            if (retrievalStatus.exists && indexStatus.exists) {
              effectiveLoadMode = 'index';
            } else {
              effectiveLoadMode = 'full';
              autoTip = cachePolicy === 'read-only';
            }
          }
        }
        if (effectiveLoadMode === 'index' && !cacheEnabled) {
          throw new Error(
            'Index load mode requires retrieval cache usage. Remove --no-cache or use --load-mode full.'
          );
        }

        if (autoTip) {
          process.stderr.write(
            'Tip: run "cad ctx cache warm --index --embeddings" for faster index-mode retrieval.\n'
          );
        }

        let runtimeSnapshot: StoreSnapshot | undefined;
        let runtimeProjectRoot: string | undefined;
        let units: ParsedContextUnit[] = [];
        let cacheKey: string | undefined;
        if (effectiveLoadMode === 'full') {
          const runtime = await loadContextRuntimeWithLayout(layout, storeRoot, { cachePolicy });
          runtimeSnapshot = runtime.snapshot;
          runtimeProjectRoot = runtime.projectRoot;
          units = runtime.units;
          cacheKey = runtime.cacheKey;
          if (cacheEnabled && cachePolicy === 'read-write') {
            const indexStatus = await getContextIndexCacheStatus({
              key: runtime.cacheKey,
              includeDeprecated,
              projectRoot: runtime.projectRoot
            });
            if (!indexStatus.exists) {
              try {
                await warmContextIndexCache({
                  units: runtime.units,
                  fingerprints: runtime.fingerprints,
                  includeDeprecated,
                  projectRoot: runtime.projectRoot,
                  contextRoot: storeRoot,
                  cachePolicy
                });
              } catch {
                // Non-fatal: package command can continue in full mode.
              }
            }
          }
        }

        const goalRegistryPath = options.goalFile
          ? resolvePathFromProjectRoot(layout.projectRoot, options.goalFile)
          : path.join(layout.registriesRoot, 'goals_registry.md');

        const canUseSnapshotGoals = !options.goalFile && runtimeSnapshot !== undefined;
        const snapshotGoalById = runtimeSnapshot
          ? new Map(runtimeSnapshot.payload.goals.map((goal) => [goal.id, goal]))
          : undefined;
        const goalStore = canUseSnapshotGoals ? undefined : new GoalStore({ registryPath: goalRegistryPath });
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
          if (canUseSnapshotGoals && runtimeSnapshot) {
            allGoals = runtimeSnapshot.payload.goals;
          } else {
            const liveGoalStore = goalStore ?? new GoalStore({ registryPath: goalRegistryPath });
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
        const budgetTokens = options.budgetTokens
          ? parsePositiveIntOrThrow(options.budgetTokens, '--budget-tokens')
          : undefined;
        let maxUnits = parsePositiveIntOrThrow(options.maxUnits, '--max-units');

        if (profile?.package?.layer !== undefined && !wasFlagProvided('--layer')) {
          layer = profile.package.layer;
        }
        if (
          profile?.package?.budget_chars !== undefined &&
          !wasFlagProvided('--budget') &&
          !wasFlagProvided('--budget-tokens')
        ) {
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
        const feedbackMinEvents = parsePositiveIntOrThrow(
          options.feedbackMinEvents,
          '--feedback-min-events'
        );
        const feedbackFile = resolvePathFromProjectRoot(
          layout.projectRoot,
          options.feedbackFile ?? '.cad/feedback/events.jsonl'
        );
        let feedbackEvents: Awaited<ReturnType<typeof readRetrievalFeedbackEvents>> = [];
        let effectiveStrategy = strategy;
        const feedbackModelMeta: FeedbackModelMeta = {
          requested: strategy === 'adaptive-v2',
          feedback_file: toPosixRelative(layout.projectRoot, feedbackFile),
          min_events: feedbackMinEvents,
          events: 0,
          applied: false,
          requested_strategy: strategy,
          effective_strategy: strategy
        };
        if (strategy === 'adaptive-v2') {
          feedbackEvents = await readRetrievalFeedbackEvents({
            projectRoot: layout.projectRoot,
            ...(options.feedbackFile ? { filePath: options.feedbackFile } : {})
          }).catch(() => []);
          feedbackModelMeta.events = feedbackEvents.length;
          if (feedbackEvents.length < feedbackMinEvents) {
            effectiveStrategy = 'hybrid-v2';
            feedbackModelMeta.effective_strategy = effectiveStrategy;
            feedbackModelMeta.fallback_reason = `insufficient_feedback_events:${feedbackEvents.length}<${feedbackMinEvents}`;
          }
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
          hybridV2.lexical_rarity_boost = parseFloatOrThrow(options.hybridLexicalRarity, '--hybrid-lexical-rarity');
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
        let componentCatalog = [] as Awaited<ReturnType<ComponentStore['list']>>;
        if (effectiveStrategy === 'adaptive-v1' || effectiveStrategy === 'adaptive-v2') {
          if (runtimeSnapshot) {
            componentCatalog = runtimeSnapshot.payload.components;
          } else {
            try {
              componentCatalog = await new ComponentStore({
                registryPath: path.join(layout.registriesRoot, 'component_registry.md')
              }).list();
            } catch {
              componentCatalog = [];
            }
          }
        }

        const planOptionsBase = {
          ...(task ? { task } : {}),
          goals: selectedGoals,
          components: options.component,
          ...(effectiveStrategy === 'adaptive-v1' || effectiveStrategy === 'adaptive-v2'
            ? { componentCatalog }
            : {}),
          layer,
          ...(budgetTokens !== undefined ? { budgetTokens } : { budgetChars }),
          maxUnits,
          strategy: effectiveStrategy,
          includeDeprecated,
          ...(profile?.package?.acceptance_weight !== undefined
            ? { acceptanceWeight: profile.package.acceptance_weight }
            : {}),
          ...(hasWeightOverrides ? { weights } : {}),
          ...(hasHybridOverrides ? { hybridV2 } : {}),
          ...(options.diagnostics ? { diagnostics: true } : {}),
          ...(options.explain ? { explain: true } : {})
        };

        let plan: ContextPackagePlan;
        let retrievalCacheHit: boolean | null = null;
        if (effectiveLoadMode === 'index') {
          if (!cacheEnabled) {
            throw new Error(
              'Index load mode requires retrieval cache usage. Remove --no-cache or use --load-mode full.'
            );
          }
          const indexRuntime = await loadContextIndexEntriesOrThrow({
            layout,
            contextRoot: storeRoot,
            includeDeprecated
          });
          cacheKey = indexRuntime.key;
          const retrievalLoaded = await loadRetrievalCorpusCache({
            key: indexRuntime.key,
            includeDeprecated,
            projectRoot: layout.projectRoot
          });
          const indexUnits = indexRuntime.units.map((entry) => toParsedUnitFromCompiledIndex(entry));
          let retrievalCorpus = retrievalLoaded.cacheHit ? retrievalLoaded.caches : undefined;
          if (!retrievalCorpus) {
            if (cachePolicy === 'read-write') {
              const created = await getOrCreateRetrievalCorpusCache({
                units: indexUnits,
                key: indexRuntime.key,
                includeDeprecated,
                projectRoot: layout.projectRoot,
                cachePolicy
              });
              retrievalCacheHit = created.cacheHit;
              retrievalCorpus = created.caches;
            } else {
              throw new Error(
                `Retrieval cache miss for key ${indexRuntime.key}. Rebuild with "cad ctx cache warm --index".`
              );
            }
	          } else {
	            retrievalCacheHit = true;
	          }

	          const acceptanceModel = await resolveAcceptanceModelForAdaptiveV2({
	            strategy: effectiveStrategy,
	            feedbackEvents,
	            feedbackMinEvents,
	            units: indexUnits,
	            storeFingerprintKey: indexRuntime.key,
	            projectRoot: layout.projectRoot,
	            feedbackFile,
	            feedbackModelMeta
	          });

          plan = buildContextPackagePlan({
            units: indexUnits,
            ...planOptionsBase,
            haystackCache: retrievalCorpus.haystackCache,
            tokenDocumentFrequency: retrievalCorpus.token_df,
            relatedGraph: retrievalCorpus.related_graph,
            costCharsById: retrievalCorpus.cost_chars_by_id,
            corpusIndex: retrievalCorpus.index,
            ...(acceptanceModel ? { acceptanceModel } : {})
          });
          const indexEntriesById = new Map(indexRuntime.units.map((entry) => [entry.id, entry]));
          const materialized = await materializeContextUnitsById({
            projectRoot: layout.projectRoot,
            contextRoot: storeRoot,
            indexEntriesById,
            ids: plan.units.map((entry) => entry.id)
          });
          const pkg = await enrichContextPackageWithSupplementalSources({
            projectRoot: layout.projectRoot,
            pkg: materializeContextPackageFromPlan({
              plan,
              unitsById: materialized
            })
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
                ...(cacheKey
                    ? {
                        cache: {
                          key: cacheKey,
                          enabled: cacheEnabled,
                          retrieval_cache_hit: retrievalCacheHit
                        }
                      }
                    : {}),
                  ...(feedbackModelMeta.requested ? { feedback_model: feedbackModelMeta } : {}),
                  load_mode: effectiveLoadMode,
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
          process.stdout.write(`Load mode: ${effectiveLoadMode}\n`);
          if (pkg.strategy !== 'legacy' || wasFlagProvided('--strategy')) {
            process.stdout.write(`Strategy: ${pkg.strategy}\n`);
          }
          if (feedbackModelMeta.requested) {
            if (feedbackModelMeta.applied) {
              process.stdout.write(
                `Feedback model: applied (${feedbackModelMeta.events} events, min=${feedbackModelMeta.min_events})\n`
              );
            } else {
              process.stdout.write(
                `Feedback model: fallback to ${feedbackModelMeta.effective_strategy} (${feedbackModelMeta.fallback_reason ?? 'model unavailable'})\n`
              );
            }
          }
          if (pkg.goals.length > 0) process.stdout.write(`Goals: ${pkg.goals.map((g) => g.id).join(', ')}\n`);
          if (pkg.components.length > 0) process.stdout.write(`Components: ${pkg.components.join(', ')}\n`);
          process.stdout.write(
            `Budget: ${pkg.budget.used}/${pkg.budget.chars} chars (YAML), ${pkg.budget.tokens?.used ?? 0}/${pkg.budget.tokens?.requested ?? 0} tokens, Units: ${pkg.units.length}${
              pkg.truncated ? ' (truncated)' : ''
            }\n`
          );
          if ((pkg.supplemental_sources?.length ?? 0) > 0) {
            process.stdout.write(
              `Supplemental sources: ${pkg.supplemental_sources?.length ?? 0} runtime/code artifacts\n`
            );
          }
          if (options.diagnostics && pkg.diagnostics) {
            const w = pkg.diagnostics.weights;
            process.stdout.write(
              `Weights: core_type=${w.core_type}, core_applies=${w.core_applies}, goal=${w.goal}, component=${w.component}, task_token=${w.task_token}, related=${w.related}\n`
            );
          }
          process.stdout.write('Return:\n');
          for (const entry of pkg.units) {
            const why = entry.why.length > 0 ? entry.why.join('; ') : 'matched';
            process.stdout.write(`- ${entry.unit.id}: ${entry.summary} (${entry.unit.type}) - ${why}\n`);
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
          if ((pkg.supplemental_sources?.length ?? 0) > 0) {
            process.stdout.write('Supplemental:\n');
            for (const source of pkg.supplemental_sources ?? []) {
              process.stdout.write(
                `- ${source.title}: ${source.summary}${source.path ? ` [${source.path}]` : ''}\n`
              );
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
              process.stdout.write(`- adaptive task family: ${pkg.explanation.adaptive_v1.task_family}\n`);
              if (pkg.explanation.adaptive_v1.inferred_components.length > 0) {
                process.stdout.write(
                  `- inferred components: ${pkg.explanation.adaptive_v1.inferred_components.join(', ')}\n`
                );
              }
            }
            process.stdout.write(
              `- layer=${pkg.explanation.layer}, budget=${pkg.explanation.budget.used}/${pkg.explanation.budget.chars} chars, tokens=${pkg.explanation.budget.tokens?.used ?? 0}/${pkg.explanation.budget.tokens?.requested ?? 0}, truncated=${pkg.explanation.budget.truncated}\n`
            );
            process.stdout.write(
              `- exclusions: ${
                pkg.explanation.exclusions.length === 0
                  ? 'none'
                  : pkg.explanation.exclusions.map((item) => `${item.id}:${item.reason}`).join(', ')
              }\n`
            );
          }
          return;
        }

	        let retrievalCorpus: ReturnType<typeof precomputeRetrievalCorpusCaches> | undefined;
	        if (cacheEnabled && cacheKey) {
          const loaded = await loadRetrievalCorpusCache({
            key: cacheKey,
            includeDeprecated,
            projectRoot: layout.projectRoot
          });
          if (loaded.cacheHit) {
            retrievalCacheHit = true;
            retrievalCorpus = loaded.caches;
          } else if (cachePolicy === 'read-write') {
            const created = await getOrCreateRetrievalCorpusCache({
              units,
              key: cacheKey,
              includeDeprecated,
              projectRoot: runtimeProjectRoot ?? layout.projectRoot,
              cachePolicy
            });
            retrievalCacheHit = created.cacheHit;
            retrievalCorpus = created.caches;
          } else {
            retrievalCacheHit = false;
	            retrievalCorpus = precomputeRetrievalCorpusCaches(units, { includeDeprecated });
	          }
	        }
	        const acceptanceModel = await resolveAcceptanceModelForAdaptiveV2({
	          strategy: effectiveStrategy,
	          feedbackEvents,
	          feedbackMinEvents,
	          units,
	          storeFingerprintKey: cacheKey,
	          projectRoot: layout.projectRoot,
	          feedbackFile,
	          feedbackModelMeta
	        });
	        plan = buildContextPackagePlan({
	          units,
          ...planOptionsBase,
          ...(retrievalCorpus
            ? {
                haystackCache: retrievalCorpus.haystackCache,
                tokenDocumentFrequency: retrievalCorpus.token_df,
                relatedGraph: retrievalCorpus.related_graph,
                costCharsById: retrievalCorpus.cost_chars_by_id,
                corpusIndex: retrievalCorpus.index
              }
            : {}),
          ...(acceptanceModel ? { acceptanceModel } : {})
        });
        const unitsById = new Map(units.map((unit) => [unit.id, unit]));
        const pkg = await enrichContextPackageWithSupplementalSources({
          projectRoot: layout.projectRoot,
          pkg: materializeContextPackageFromPlan({
            plan,
            unitsById
          })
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
                ...(cacheKey
                  ? {
                      cache: {
                        key: cacheKey,
                        enabled: cacheEnabled,
                        retrieval_cache_hit: retrievalCacheHit
                      }
                    }
                  : {}),
                ...(feedbackModelMeta.requested ? { feedback_model: feedbackModelMeta } : {}),
                load_mode: effectiveLoadMode,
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
        if (feedbackModelMeta.requested) {
          if (feedbackModelMeta.applied) {
            process.stdout.write(
              `Feedback model: applied (${feedbackModelMeta.events} events, min=${feedbackModelMeta.min_events})\n`
            );
          } else {
            process.stdout.write(
              `Feedback model: fallback to ${feedbackModelMeta.effective_strategy} (${feedbackModelMeta.fallback_reason ?? 'model unavailable'})\n`
            );
          }
        }
        if (pkg.goals.length > 0) process.stdout.write(`Goals: ${pkg.goals.map((g) => g.id).join(', ')}\n`);
        if (pkg.components.length > 0) process.stdout.write(`Components: ${pkg.components.join(', ')}\n`);
        process.stdout.write(
          `Budget: ${pkg.budget.used}/${pkg.budget.chars} chars (YAML), ${pkg.budget.tokens?.used ?? 0}/${pkg.budget.tokens?.requested ?? 0} tokens, Units: ${pkg.units.length}${
            pkg.truncated ? ' (truncated)' : ''
          }\n`
        );
        if ((pkg.supplemental_sources?.length ?? 0) > 0) {
          process.stdout.write(
            `Supplemental sources: ${pkg.supplemental_sources?.length ?? 0} runtime/code artifacts\n`
          );
        }
        if (options.diagnostics && pkg.diagnostics) {
          const w = pkg.diagnostics.weights;
          process.stdout.write(
            `Weights: core_type=${w.core_type}, core_applies=${w.core_applies}, goal=${w.goal}, component=${w.component}, task_token=${w.task_token}, related=${w.related}\n`
          );
        }
        process.stdout.write('Return:\n');
        for (const entry of pkg.units) {
          const why = entry.why.length > 0 ? entry.why.join('; ') : 'matched';
          process.stdout.write(`- ${entry.unit.id}: ${entry.summary} (${entry.unit.type}) - ${why}\n`);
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
        if ((pkg.supplemental_sources?.length ?? 0) > 0) {
          process.stdout.write('Supplemental:\n');
          for (const source of pkg.supplemental_sources ?? []) {
            process.stdout.write(
              `- ${source.title}: ${source.summary}${source.path ? ` [${source.path}]` : ''}\n`
            );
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
            process.stdout.write(`- adaptive task family: ${pkg.explanation.adaptive_v1.task_family}\n`);
            if (pkg.explanation.adaptive_v1.inferred_components.length > 0) {
              process.stdout.write(
                `- inferred components: ${pkg.explanation.adaptive_v1.inferred_components.join(', ')}\n`
              );
            }
          }
          process.stdout.write(
            `- layer=${pkg.explanation.layer}, budget=${pkg.explanation.budget.used}/${pkg.explanation.budget.chars} chars, tokens=${pkg.explanation.budget.tokens?.used ?? 0}/${pkg.explanation.budget.tokens?.requested ?? 0}, truncated=${pkg.explanation.budget.truncated}\n`
          );
          process.stdout.write(
            `- exclusions: ${
              pkg.explanation.exclusions.length === 0
                ? 'none'
                : pkg.explanation.exclusions.map((item) => `${item.id}:${item.reason}`).join(', ')
            }\n`
          );
        }
      }
    );
}
