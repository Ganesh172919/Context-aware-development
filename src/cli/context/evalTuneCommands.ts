import type { Command } from 'commander';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { evaluateRetrievalSuite, type RetrievalEvalGoal, type RetrievalEvalMode } from '../../context-engine/evaluation.js';
import { precomputeSemanticEmbeddings } from '../../context-engine/semanticSearch.js';
import {
  DEFAULT_ACCEPTANCE_WEIGHT,
  DEFAULT_RETRIEVAL_DEFAULTS,
  precomputeRetrievalCorpusCaches
} from '../../context-engine/retrieval.js';
import {
  profileWeightsToRetrievalWeights,
  RetrievalTuneObjectiveSchema,
  type RetrievalProfile
} from '../../context-engine/retrievalProfileSchema.js';
import { tuneRetrievalProfile } from '../../context-engine/retrievalTuning.js';
import type { AcceptanceModel } from '../../cognition/acceptanceModel.js';
import { toAcceptanceFeedbackEvents, toAcceptanceModelUnits } from '../../cognition/kernel.js';
import { GoalStore } from '../../goal-tracker/goalStore.js';
import {
  computeFeedbackFileFingerprint,
  getOrCreateAcceptanceModelCache,
  resolveAcceptanceModelCacheKey
} from '../../runtime/acceptanceModelCache.js';
import {
  getOrCreateRetrievalCorpusCache,
  loadRetrievalCorpusCache,
  loadSemsearchEmbeddingCache,
  warmSemsearchEmbeddingCache
} from '../../runtime/contextCache.js';
import { resolveCachePolicy } from '../../runtime/cachePolicy.js';
import { readRetrievalFeedbackEvents } from '../../runtime/feedbackStore.js';
import { resolveProjectLayout, resolvePathFromProjectRoot } from '../../runtime/projectLayout.js';
import {
  loadEvalSuiteFromPath,
  loadRetrievalProfilesDocument,
  loadContextRuntimeWithLayout,
  parseFloatOrThrow,
  parsePositiveIntOrThrow,
  requireRetrievalProfile,
  resolveStoreRoot
} from './common.js';

function toPosixRelative(projectRoot: string, absolutePath: string): string {
  return path.relative(projectRoot, absolutePath).replaceAll('\\', '/');
}

export function registerContextEvalTuneCommands(cmd: Command): void {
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
    .option('--feedback-file <path>', 'Feedback JSONL path for adaptive-v2 priors')
    .option(
      '--feedback-min-events <n>',
      'Minimum feedback events required for adaptive-v2 before fallback to hybrid-v2',
      '10'
    )
    .option('--acceptance-weight <n>', 'Adaptive-v2 acceptance prior weight override')
    .option('--no-cache', 'Disable persistent cache lookup for this run')
    .option(
      '--cache-policy <policy>',
      'Cache policy: read-write|read-only (default: CAD_CACHE_POLICY or read-write)'
    )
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
        feedbackFile?: string;
        feedbackMinEvents: string;
        acceptanceWeight?: string;
        cache?: boolean;
        cachePolicy?: string;
        json?: boolean;
        out?: string;
      }) => {
        const mode = options.mode.trim().toLowerCase();
        if (mode !== 'package' && mode !== 'semsearch' && mode !== 'both') {
          throw new Error(`Invalid --mode ${options.mode}; expected package|semsearch|both`);
        }

        const topK = parsePositiveIntOrThrow(options.topK, '--top-k');
        const layout = await resolveProjectLayout();
        const loadedSuite = await loadEvalSuiteFromPath(layout, options.suite);
        const suitePath = loadedSuite.suitePath;
        const suite = loadedSuite.suite;
        const storeRoot = resolveStoreRoot(layout, options.root);
        const cacheEnabled = options.cache !== false;
        const cachePolicy = resolveCachePolicy(options.cachePolicy);
        const runtime = await loadContextRuntimeWithLayout(layout, storeRoot, { cachePolicy });
        const units = runtime.units;

        const goalRegistryPath = options.goalFile
          ? resolvePathFromProjectRoot(layout.projectRoot, options.goalFile)
          : path.join(layout.registriesRoot, 'goals_registry.md');
        const goalsSource =
          !options.goalFile && runtime.snapshot
            ? runtime.snapshot.payload.goals
            : await new GoalStore({ registryPath: goalRegistryPath }).list();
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
          packageProfile = await requireRetrievalProfile(layout, options.packageProfile, options.profileFile);
          if (!packageProfile.package) {
            throw new Error(`Profile ${packageProfile.name} does not define package settings`);
          }
        }
        if (options.semsearchProfile) {
          semsearchProfile = await requireRetrievalProfile(layout, options.semsearchProfile, options.profileFile);
          if (!semsearchProfile.semsearch) {
            throw new Error(`Profile ${semsearchProfile.name} does not define semsearch settings`);
          }
        }
        const packageProfileWeights = packageProfile ? profileWeightsToRetrievalWeights(packageProfile) : undefined;
        const packageIncludeDeprecated = packageProfile?.package?.include_deprecated ?? false;
        const semsearchIncludeDeprecated = semsearchProfile?.semsearch?.include_deprecated ?? false;
        const semsearchDims = semsearchProfile?.semsearch?.dims ?? 512;
        const packageModeEnabled = mode === 'package' || mode === 'both';
        const semsearchModeEnabled = mode === 'semsearch' || mode === 'both';
        const packageProfileConfig = packageProfile?.package;
        const semsearchProfileConfig = semsearchProfile?.semsearch;
        const feedbackMinEvents = parsePositiveIntOrThrow(
          options.feedbackMinEvents,
          '--feedback-min-events'
        );
        const packageRequestedStrategy = packageProfileConfig?.strategy ?? DEFAULT_RETRIEVAL_DEFAULTS.strategy;
        const feedbackFile = resolvePathFromProjectRoot(
          layout.projectRoot,
          options.feedbackFile ?? '.cad/feedback/events.jsonl'
        );
        const acceptanceWeight =
          options.acceptanceWeight !== undefined
            ? parseFloatOrThrow(options.acceptanceWeight, '--acceptance-weight')
            : packageProfileConfig?.acceptance_weight;
        if (acceptanceWeight !== undefined && acceptanceWeight < 0) {
          throw new Error(
            `Invalid --acceptance-weight ${options.acceptanceWeight}; expected a non-negative number`
          );
        }
        let packageEffectiveStrategy = packageRequestedStrategy;
        let packageFeedbackEvents = 0;
        let packageFeedbackModelApplied = false;
        let packageFallbackReason: string | undefined;
        let packageAcceptanceModel: AcceptanceModel | undefined;
        if (packageModeEnabled && packageRequestedStrategy === 'adaptive-v2') {
          const feedbackEvents = await readRetrievalFeedbackEvents({
            projectRoot: layout.projectRoot,
            ...(options.feedbackFile ? { filePath: options.feedbackFile } : {})
          }).catch(() => []);
          packageFeedbackEvents = feedbackEvents.length;
          if (feedbackEvents.length < feedbackMinEvents) {
            packageEffectiveStrategy = 'hybrid-v2';
            packageFallbackReason = `insufficient_feedback_events:${feedbackEvents.length}<${feedbackMinEvents}`;
          } else {
            const feedbackFingerprint = await computeFeedbackFileFingerprint({
              projectRoot: layout.projectRoot,
              ...(options.feedbackFile ? { filePath: options.feedbackFile } : {})
            });
            const acceptanceModelKey = resolveAcceptanceModelCacheKey({
              store_fingerprint_key: runtime.cacheKey,
              feedback_fingerprint: feedbackFingerprint,
              feedback_min_events: feedbackMinEvents
            });
            const cachedModel = await getOrCreateAcceptanceModelCache({
              key: acceptanceModelKey,
              events: toAcceptanceFeedbackEvents(feedbackEvents),
              units: toAcceptanceModelUnits(units),
              projectRoot: layout.projectRoot,
              cachePolicy
            });
            packageAcceptanceModel = cachedModel.model;
            packageFeedbackModelApplied = true;
          }
        }
        const packageRunMetadata =
          packageModeEnabled
            ? {
                requested_strategy: packageRequestedStrategy,
                effective_strategy: packageEffectiveStrategy,
                ...(packageRequestedStrategy === 'adaptive-v2'
                  ? { feedback_file: toPosixRelative(layout.projectRoot, feedbackFile) }
                  : {}),
                feedback_events: packageFeedbackEvents,
                feedback_model_applied: packageFeedbackModelApplied,
                acceptance_weight: acceptanceWeight ?? DEFAULT_ACCEPTANCE_WEIGHT,
                ...(packageFallbackReason ? { fallback_reason: packageFallbackReason } : {})
              }
            : undefined;

        let retrievalCaches:
          | {
              cacheHit: boolean;
              caches: ReturnType<typeof precomputeRetrievalCorpusCaches>;
            }
          | undefined;
        if (cacheEnabled && runtime.cacheKey && packageModeEnabled) {
          if (cachePolicy === 'read-write') {
            const created = await getOrCreateRetrievalCorpusCache({
              units,
              key: runtime.cacheKey,
              includeDeprecated: packageIncludeDeprecated,
              projectRoot: runtime.projectRoot,
              cachePolicy
            });
            retrievalCaches = {
              cacheHit: created.cacheHit,
              caches: created.caches
            };
          } else {
            const loaded = await loadRetrievalCorpusCache({
              key: runtime.cacheKey,
              includeDeprecated: packageIncludeDeprecated,
              projectRoot: runtime.projectRoot
            });
            retrievalCaches = loaded.cacheHit
              ? { cacheHit: true, caches: loaded.caches }
              : {
                  cacheHit: false,
                  caches: precomputeRetrievalCorpusCaches(units, {
                    includeDeprecated: packageIncludeDeprecated
                  })
                };
          }
        }

        let semsearchEmbedding:
          | {
              cacheHit: boolean;
              cache: ReturnType<typeof precomputeSemanticEmbeddings>;
            }
          | undefined;
        if (cacheEnabled && runtime.cacheKey && semsearchModeEnabled) {
          const loaded = await loadSemsearchEmbeddingCache({
            key: runtime.cacheKey,
            dims: semsearchDims,
            includeDeprecated: semsearchIncludeDeprecated,
            projectRoot: runtime.projectRoot
          });
          if (loaded.cacheHit) {
            semsearchEmbedding = {
              cacheHit: true,
              cache: loaded.cache
            };
          } else if (cachePolicy === 'read-write') {
            try {
              await warmSemsearchEmbeddingCache({
                units,
                fingerprints: runtime.fingerprints,
                dims: semsearchDims,
                includeDeprecated: semsearchIncludeDeprecated,
                projectRoot: runtime.projectRoot,
                cachePolicy
              });
              const warmed = await loadSemsearchEmbeddingCache({
                key: runtime.cacheKey,
                dims: semsearchDims,
                includeDeprecated: semsearchIncludeDeprecated,
                projectRoot: runtime.projectRoot
              });
              if (warmed.cacheHit) {
                semsearchEmbedding = {
                  cacheHit: false,
                  cache: warmed.cache
                };
              }
            } catch {
              semsearchEmbedding = undefined;
            }
            if (!semsearchEmbedding) {
              const eligibleUnits = semsearchIncludeDeprecated
                ? units
                : units.filter((unit) => unit.validity.state !== 'deprecated');
              semsearchEmbedding = {
                cacheHit: false,
                cache: precomputeSemanticEmbeddings(eligibleUnits, semsearchDims)
              };
            }
          } else {
            const eligibleUnits = semsearchIncludeDeprecated
              ? units
              : units.filter((unit) => unit.validity.state !== 'deprecated');
            semsearchEmbedding = {
              cacheHit: false,
              cache: precomputeSemanticEmbeddings(eligibleUnits, semsearchDims)
            };
          }
        }

        const report = evaluateRetrievalSuite({
          suite,
          units,
          goals,
          mode: mode as RetrievalEvalMode,
          topK,
          ...(packageModeEnabled
            ? {
                packageOptions: {
                  ...(packageProfileConfig?.layer !== undefined ? { layer: packageProfileConfig.layer } : {}),
                  ...(packageProfileConfig?.budget_chars !== undefined
                    ? { budgetChars: packageProfileConfig.budget_chars }
                    : {}),
                  ...(packageProfileConfig?.max_units !== undefined ? { maxUnits: packageProfileConfig.max_units } : {}),
                  ...(packageProfileConfig?.include_deprecated !== undefined
                    ? { includeDeprecated: packageProfileConfig.include_deprecated }
                    : {}),
                  strategy: packageEffectiveStrategy,
                  ...(packageProfileConfig?.hybrid_v2 !== undefined
                    ? {
                        hybridV2: {
                          ...(packageProfileConfig.hybrid_v2.lexical_rarity_boost !== undefined
                            ? { lexical_rarity_boost: packageProfileConfig.hybrid_v2.lexical_rarity_boost }
                            : {}),
                          ...(packageProfileConfig.hybrid_v2.related_proximity_boost !== undefined
                            ? {
                                related_proximity_boost: packageProfileConfig.hybrid_v2.related_proximity_boost
                              }
                            : {})
                        }
                      }
                    : {}),
                  ...(packageProfileWeights ? { weights: packageProfileWeights } : {}),
                  ...(packageAcceptanceModel ? { acceptanceModel: packageAcceptanceModel } : {}),
                  ...(acceptanceWeight !== undefined ? { acceptanceWeight } : {}),
                  ...(retrievalCaches
                    ? {
                        haystackCache: retrievalCaches.caches.haystackCache,
                        tokenDocumentFrequency: retrievalCaches.caches.token_df,
                        relatedGraph: retrievalCaches.caches.related_graph,
                        costCharsById: retrievalCaches.caches.cost_chars_by_id,
                        corpusIndex: retrievalCaches.caches.index
                      }
                    : {})
                }
              }
            : {}),
          ...(semsearchModeEnabled
            ? {
                semsearchOptions: {
                  ...(semsearchProfileConfig?.limit !== undefined ? { limit: semsearchProfileConfig.limit } : {}),
                  ...(semsearchProfileConfig?.dims !== undefined ? { dims: semsearchProfileConfig.dims } : {}),
                  ...(semsearchProfileConfig?.include_deprecated !== undefined
                    ? { includeDeprecated: semsearchProfileConfig.include_deprecated }
                    : {}),
                  ...(semsearchEmbedding ? { embeddingCache: semsearchEmbedding.cache } : {})
                }
              }
            : {}),
          ...(packageRunMetadata ? { packageRunMetadata } : {})
        });

        if (options.out) {
          const outPath = resolvePathFromProjectRoot(layout.projectRoot, options.out);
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
                        semsearch_embedding_cache_hit: semsearchEmbedding?.cacheHit ?? null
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
        if (report.package_run) {
          process.stdout.write(
            `package run: requested=${report.package_run.requested_strategy}, effective=${report.package_run.effective_strategy}, feedback_events=${report.package_run.feedback_events}, feedback_model_applied=${report.package_run.feedback_model_applied}, acceptance_weight=${report.package_run.acceptance_weight}\n`
          );
          if (report.package_run.fallback_reason) {
            process.stdout.write(`package fallback: ${report.package_run.fallback_reason}\n`);
          }
        }
        if (report.package) {
          process.stdout.write(
            `package: P@k=${report.package.macro.precision_at_k.toFixed(3)} R@k=${report.package.macro.recall_at_k.toFixed(3)} MRR@k=${report.package.macro.mrr_at_k.toFixed(3)}\n`
          );
          if (report.package.zero_hit_case_ids && report.package.zero_hit_case_ids.length > 0) {
            process.stdout.write(`package zero-hit: ${report.package.zero_hit_case_ids.join(', ')}\n`);
          }
        }
        if (report.semsearch) {
          process.stdout.write(
            `semsearch: P@k=${report.semsearch.macro.precision_at_k.toFixed(3)} R@k=${report.semsearch.macro.recall_at_k.toFixed(3)} MRR@k=${report.semsearch.macro.mrr_at_k.toFixed(3)}\n`
          );
          if (report.semsearch.zero_hit_case_ids && report.semsearch.zero_hit_case_ids.length > 0) {
            process.stdout.write(`semsearch zero-hit: ${report.semsearch.zero_hit_case_ids.join(', ')}\n`);
          }
        }
        if (options.out) {
          process.stdout.write(
            `Wrote ${path.relative(layout.projectRoot, resolvePathFromProjectRoot(layout.projectRoot, options.out))}\n`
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

        const layout = await resolveProjectLayout();
        const topK = parsePositiveIntOrThrow(options.topK, '--top-k');
        const loadedSuites = await Promise.all(
          options.suite.map((suitePathLike) => loadEvalSuiteFromPath(layout, suitePathLike))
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

        const storeRoot = resolveStoreRoot(layout, options.root);
        const runtime = await loadContextRuntimeWithLayout(layout, storeRoot);
        const units = runtime.units;

        const goalRegistryPath = options.goalFile
          ? resolvePathFromProjectRoot(layout.projectRoot, options.goalFile)
          : path.join(layout.registriesRoot, 'goals_registry.md');
        const goalsSource =
          !options.goalFile && runtime.snapshot
            ? runtime.snapshot.payload.goals
            : await new GoalStore({ registryPath: goalRegistryPath }).list();
        const goals = goalsSource.map(
          (goal): RetrievalEvalGoal => ({
            id: goal.id,
            statement: goal.statement,
            related_context: goal.related_context,
            status: goal.status
          })
        );

        const candidates = options.profileFile
          ? (await loadRetrievalProfilesDocument(layout, options.profileFile)).profiles
          : undefined;
        const feedbackEvents = options.feedbackFile
          ? await readRetrievalFeedbackEvents({
              projectRoot: layout.projectRoot,
              filePath: options.feedbackFile
            })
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

        const outPath = resolvePathFromProjectRoot(layout.projectRoot, options.out);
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
        process.stdout.write(`Wrote ${path.relative(layout.projectRoot, outPath)}\n`);
        process.stdout.write('Recommended profile block:\n');
        process.stdout.write(`${result.recommended_profile_yaml}\n`);
      }
    );
}
