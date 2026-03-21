/**
 * `cad metrics|stats` — Local observability and “repo health” reporting.
 *
 * Metrics are derived from the live stores:
 * - Context units (Context Store)
 * - Goals, decisions, invariants, components (registries)
 * - Iterations (iteration store)
 *
 * The output is intended for both humans and automated checks:
 * - text output for day-to-day use
 * - `--json` for tooling and experiment logs
 *
 * References:
 * - Metric definitions: `src/analytics/metrics.ts`
 * - Reproducibility logging: `docs/experiment-logs/`
 */
import { Command } from 'commander';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { createHash } from 'node:crypto';
import { computeMetricsSummary } from '../analytics/metrics.js';
import { buildAdoptionSnapshot } from '../analytics/adoptionSnapshot.js';
import { buildProductMetricsSnapshot } from '../analytics/productMetricsSnapshot.js';
import { listLocalRuns } from '../agent/localAgent.js';
import type { ContextCompiledIndexUnit } from '../context-engine/indexRenderer.js';
import type { ParsedContextUnit } from '../context-engine/io.js';
import { computeContextReview } from '../context-engine/contextReview.js';
import { listContextSuggestions } from '../context-engine/contextSuggestion.js';
import {
  canonicalizeRetrievalText,
  precomputeRetrievalHaystacks
} from '../context-engine/retrieval.js';
import { readRetrievalFeedbackEvents } from '../runtime/feedbackStore.js';
import { listTaskSessions, readProductivityEvents } from '../runtime/taskSession.js';
import { GoalStore } from '../goal-tracker/goalStore.js';
import { runGoalDoctor } from '../goal-tracker/goalDoctor.js';
import { DecisionHistoryStore } from '../decision-recorder/decisionHistoryStore.js';
import { InvariantStore } from '../invariant-guardian/invariantStore.js';
import { ComponentStore } from '../component-registry/componentStore.js';
import { IterationStore } from '../iteration-memory/iterationStore.js';
import { getContextIndexCacheStatus, loadContextIndexCache } from '../runtime/contextIndexCache.js';
import {
  computeStoreFingerprints,
  loadStoreSnapshot,
  type FileFingerprint
} from '../runtime/storeCache.js';
import { resolveContextCacheKey } from '../runtime/contextCache.js';
import { resolveProjectLayout, type ProjectLayout } from '../runtime/projectLayout.js';
import { parseContextLoadMode, type ContextLoadMode } from './loadMode.js';

function printCounts(label: string, total: number, by: Record<string, number>): void {
  const parts = Object.entries(by)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([k, v]) => `${k}:${v}`);
  process.stdout.write(`${label}: ${total}${parts.length > 0 ? ` (${parts.join(', ')})` : ''}\n`);
}

function toParsedContextUnitFromCompiledIndex(entry: ContextCompiledIndexUnit): ParsedContextUnit {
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

function increment(map: Record<string, number>, key: string): void {
  map[key] = (map[key] ?? 0) + 1;
}

function hashSha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function computeDuplicateClusterSummary(units: ParsedContextUnit[]): {
  cluster_count: number;
  units_in_clusters: number;
  max_cluster_size: number;
} {
  if (units.length <= 1) {
    return {
      cluster_count: 0,
      units_in_clusters: 0,
      max_cluster_size: 0
    };
  }

  const haystacks = precomputeRetrievalHaystacks(units);
  const groups = new Map<string, string[]>();

  for (const unit of units) {
    const haystack = haystacks.get(unit.id) ?? '';
    const canonical = canonicalizeRetrievalText(haystack);
    const hash = hashSha256(canonical);
    const ids = groups.get(hash) ?? [];
    ids.push(unit.id);
    groups.set(hash, ids);
  }

  const clusters = [...groups.values()].filter((ids) => ids.length > 1);
  let maxClusterSize = 0;
  let unitsInClusters = 0;
  for (const ids of clusters) {
    unitsInClusters += ids.length;
    if (ids.length > maxClusterSize) maxClusterSize = ids.length;
  }

  return {
    cluster_count: clusters.length,
    units_in_clusters: unitsInClusters,
    max_cluster_size: maxClusterSize
  };
}

function computeDuplicateClusterSummaryFromIndexUnits(units: ContextCompiledIndexUnit[]): {
  cluster_count: number;
  units_in_clusters: number;
  max_cluster_size: number;
} {
  if (units.length <= 1) {
    return {
      cluster_count: 0,
      units_in_clusters: 0,
      max_cluster_size: 0
    };
  }

  const counts = new Map<string, number>();
  for (const unit of units) {
    const hash = unit.derived.haystack_hash_sha256;
    counts.set(hash, (counts.get(hash) ?? 0) + 1);
  }

  let clusterCount = 0;
  let unitsInClusters = 0;
  let maxClusterSize = 0;
  for (const count of counts.values()) {
    if (count <= 1) continue;
    clusterCount += 1;
    unitsInClusters += count;
    if (count > maxClusterSize) maxClusterSize = count;
  }

  return {
    cluster_count: clusterCount,
    units_in_clusters: unitsInClusters,
    max_cluster_size: maxClusterSize
  };
}

async function computeContextCacheFingerprintKey(layout: ProjectLayout): Promise<{
  fingerprints: FileFingerprint[];
  key: string;
}> {
  const fingerprints = await computeStoreFingerprints(
    layout.projectRoot,
    layout.manifest ? { ...layout.manifest.stores } : undefined
  );
  return {
    fingerprints,
    key: resolveContextCacheKey(fingerprints)
  };
}

export function createMetricsCommands(): Command {
  const cmd = new Command('metrics')
    .alias('stats')
    .description('Analytics / observability (local metrics)');

  cmd
    .option('--json', 'Output as JSON')
    .option('--today <date>', 'Override today (YYYY-MM-DD) for staleness metrics')
    .option('--overdue <n>', 'Max overdue context units to list (text output)', '10')
    .option(
      '--snapshot <dir>',
      'Write a deterministic anonymized adoption snapshot JSON artifact to this directory'
    )
    .option(
      '--snapshot-file <file>',
      'Write a deterministic anonymized adoption snapshot JSON artifact to this file path'
    )
    .option(
      '--product-snapshot <dir>',
      'Write a deterministic product metrics snapshot JSON artifact to this directory'
    )
    .option(
      '--product-snapshot-file <file>',
      'Write a deterministic product metrics snapshot JSON artifact to this file path'
    )
    .option('--sessions-dir <path>', 'Task session directory (default: .cad/task-sessions)')
    .option(
      '--analytics-file <path>',
      'Productivity events JSONL file (default: .cad/analytics/events.jsonl)'
    )
    .option(
      '--feedback-file <path>',
      'Retrieval feedback JSONL file (default: .cad/feedback/events.jsonl)'
    )
    .option('--agent-cost', 'Include local agent run cost summaries from .cad/runs')
    .option('--suggestions-dir <path>', 'Context suggestion directory (default: .cad/suggestions)')
    .option(
      '--include-deprecated-context',
      'Include deprecated context units in review-overdue calculation'
    )
    .option('--load-mode <mode>', 'Context load mode: full|index|auto', 'auto')
    .option('--no-cache', 'Disable persistent cache lookup for this run')
    .action(
      async (options: {
        json?: boolean;
        today?: string;
        overdue: string;
        snapshot?: string;
        snapshotFile?: string;
        productSnapshot?: string;
        productSnapshotFile?: string;
        sessionsDir?: string;
        analyticsFile?: string;
        feedbackFile?: string;
        agentCost?: boolean;
        suggestionsDir?: string;
        includeDeprecatedContext?: boolean;
        loadMode: string;
        cache?: boolean;
      }) => {
        if (options.snapshot && options.snapshotFile) {
          process.stderr.write(
            'Provide either --snapshot <dir> or --snapshot-file <file>, not both.\n'
          );
          process.exitCode = 1;
          return;
        }
        if (options.productSnapshot && options.productSnapshotFile) {
          process.stderr.write(
            'Provide either --product-snapshot <dir> or --product-snapshot-file <file>, not both.\n'
          );
          process.exitCode = 1;
          return;
        }

        const layout = await resolveProjectLayout();
        const projectRoot = layout.projectRoot;
        const requestedLoadMode = parseContextLoadMode(options.loadMode);
        const cacheEnabled = options.cache !== false;
        const includeDeprecatedForIndex = true;
        let effectiveLoadMode: Exclude<ContextLoadMode, 'auto'>;
        let cacheKey: string | null = null;
        let storeSnapshotCacheHit: boolean | null = null;
        let contextIndexCacheHit: boolean | null = null;
        let derivedCacheEligibleReads = 0;
        let derivedCacheFallbackRecomputes = 0;

        if (requestedLoadMode === 'index') {
          if (!cacheEnabled) {
            throw new Error(
              'Index load mode requires cache usage. Remove --no-cache or use --load-mode full.'
            );
          }
          effectiveLoadMode = 'index';
        } else if (requestedLoadMode === 'full') {
          effectiveLoadMode = 'full';
        } else if (!cacheEnabled) {
          effectiveLoadMode = 'full';
        } else {
          const fingerprinted = await computeContextCacheFingerprintKey(layout);
          cacheKey = fingerprinted.key;
          derivedCacheEligibleReads += 1;
          const status = await getContextIndexCacheStatus({
            key: fingerprinted.key,
            includeDeprecated: includeDeprecatedForIndex,
            projectRoot
          });
          if (status.exists) {
            effectiveLoadMode = 'index';
          } else {
            effectiveLoadMode = 'full';
            derivedCacheFallbackRecomputes += 1;
          }
        }

        let payload:
          | {
              context_units: ParsedContextUnit[];
              goals: Awaited<ReturnType<GoalStore['list']>>;
              decisions: Awaited<ReturnType<DecisionHistoryStore['list']>>;
              invariants: Awaited<ReturnType<InvariantStore['list']>>;
              components: Awaited<ReturnType<ComponentStore['list']>>;
              iterations: Awaited<ReturnType<IterationStore['list']>>;
            }
          | undefined;
        let indexUnitsForQuality: ContextCompiledIndexUnit[] | undefined;

        if (effectiveLoadMode === 'index') {
          const fingerprinted = await computeContextCacheFingerprintKey(layout);
          cacheKey = fingerprinted.key;
          derivedCacheEligibleReads += 1;
          const indexLoaded = await loadContextIndexCache({
            key: fingerprinted.key,
            includeDeprecated: includeDeprecatedForIndex,
            projectRoot
          });
          if (!indexLoaded.cacheHit) {
            contextIndexCacheHit = false;
            if (requestedLoadMode === 'index') {
              throw new Error(
                `Context index cache miss for key ${fingerprinted.key}. Rebuild with "cad ctx cache warm --index --include-deprecated".`
              );
            }
            effectiveLoadMode = 'full';
            derivedCacheFallbackRecomputes += 1;
          } else {
            contextIndexCacheHit = true;
            indexUnitsForQuality = indexLoaded.units;
            const contextUnits = indexLoaded.units.map((entry) =>
              toParsedContextUnitFromCompiledIndex(entry)
            );

            const [goals, decisions, invariants, components, iterations] = await Promise.all([
              new GoalStore({
                registryPath: path.join(layout.registriesRoot, 'goals_registry.md')
              }).list(),
              new DecisionHistoryStore({
                historyPath: path.join(layout.registriesRoot, 'decision_history.md')
              }).list(),
              new InvariantStore({
                registryPath: path.join(layout.registriesRoot, 'invariants_registry.md')
              }).list(),
              new ComponentStore({
                registryPath: path.join(layout.registriesRoot, 'component_registry.md')
              }).list(),
              new IterationStore({ rootDir: layout.iterationsRoot }).list()
            ]);
            payload = {
              context_units: contextUnits,
              goals,
              decisions,
              invariants,
              components,
              iterations
            };
          }
        }

        if (effectiveLoadMode !== 'index') {
          const storeSnapshotResult = await loadStoreSnapshot({
            projectRoot,
            ...(layout.manifest ? { storeRoots: layout.manifest.stores } : {})
          });
          storeSnapshotCacheHit = storeSnapshotResult.cacheHit;
          cacheKey = storeSnapshotResult.snapshot.fingerprint_key;
          payload = storeSnapshotResult.snapshot.payload;
        }

        if (!payload) {
          throw new Error('Unable to load metrics payload');
        }

        const [feedbackEvents, taskSessions, productivityEvents, suggestions] = await Promise.all([
          readRetrievalFeedbackEvents({
            projectRoot,
            ...(options.feedbackFile ? { filePath: options.feedbackFile } : {})
          }).catch(() => []),
          listTaskSessions({
            projectRoot,
            ...(options.sessionsDir ? { sessionsDir: options.sessionsDir } : {})
          }).catch(() => []),
          readProductivityEvents({
            projectRoot,
            ...(options.analyticsFile ? { filePath: options.analyticsFile } : {})
          }).catch(() => []),
          listContextSuggestions({
            projectRoot,
            ...(options.suggestionsDir ? { suggestionsDir: options.suggestionsDir } : {})
          }).catch(() => [])
        ]);
        const agentRuns = options.agentCost ? await listLocalRuns(projectRoot) : undefined;

        const summary = computeMetricsSummary({
          ...(options.today ? { today: options.today } : {}),
          context_units: payload.context_units,
          goals: payload.goals,
          decisions: payload.decisions,
          invariants: payload.invariants,
          components: payload.components,
          iterations: payload.iterations,
          retrieval_feedback_events: feedbackEvents,
          task_sessions: taskSessions,
          productivity_events: productivityEvents,
          ...(agentRuns ? { agent_runs: agentRuns } : {}),
          include_deprecated_context: options.includeDeprecatedContext ?? false
        });

        const includeDeprecatedContext = options.includeDeprecatedContext ?? false;
        const qualityContextUnits = includeDeprecatedContext
          ? payload.context_units
          : payload.context_units.filter((unit) => unit.validity.state !== 'deprecated');
        const review = computeContextReview(qualityContextUnits, {
          today: summary.today,
          includeDeprecated: includeDeprecatedContext
        });
        const duplicateSummary = indexUnitsForQuality
          ? computeDuplicateClusterSummaryFromIndexUnits(
              includeDeprecatedContext
                ? indexUnitsForQuality
                : indexUnitsForQuality.filter((unit) => unit.validity.state !== 'deprecated')
            )
          : computeDuplicateClusterSummary(qualityContextUnits);
        const goalDoctor = runGoalDoctor({
          goals: payload.goals,
          context_units: qualityContextUnits,
          includeDeprecatedContext: includeDeprecatedContext,
          today: summary.today
        });
        const goalDoctorByCategory: Record<string, number> = {};
        const goalDoctorBySeverity: Record<string, number> = {};
        for (const finding of goalDoctor.findings) {
          increment(goalDoctorByCategory, finding.category);
          increment(goalDoctorBySeverity, finding.severity);
        }

        const productMetricsSnapshot = buildProductMetricsSnapshot({
          projectRoot,
          today: summary.today,
          storePaths: {
            contextRoot: layout.contextRoot,
            iterationsRoot: layout.iterationsRoot,
            registriesRoot: layout.registriesRoot,
            hasProjectManifest: Boolean(layout.manifest),
            fingerprintKey: cacheKey ?? 'unknown'
          },
          contextUnits: payload.context_units,
          feedbackEvents,
          taskSessions,
          productivityEvents,
          suggestions,
          includeDeprecatedContext
        });

        let snapshotOutFile: string | undefined;
        if (options.snapshot || options.snapshotFile) {
          if (options.snapshotFile) {
            snapshotOutFile = path.resolve(projectRoot, options.snapshotFile);
            await fs.mkdir(path.dirname(snapshotOutFile), { recursive: true });
          } else {
            const snapshotDir = path.resolve(projectRoot, options.snapshot!);
            await fs.mkdir(snapshotDir, { recursive: true });
            snapshotOutFile = path.join(snapshotDir, 'adoption-snapshot.v1.json');
          }
          const snapshot = buildAdoptionSnapshot({
            projectRoot,
            iterations: payload.iterations,
            sessions: taskSessions,
            feedbackEvents,
            productivityEvents,
            paths: {
              iterationsRoot: layout.iterationsRoot,
              feedbackFile: path.resolve(
                projectRoot,
                options.feedbackFile ?? '.cad/feedback/events.jsonl'
              ),
              sessionsDir: path.resolve(projectRoot, options.sessionsDir ?? '.cad/task-sessions'),
              analyticsFile: path.resolve(
                projectRoot,
                options.analyticsFile ?? '.cad/analytics/events.jsonl'
              )
            }
          });
          await fs.writeFile(snapshotOutFile, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
        }

        let productSnapshotOutFile: string | undefined;
        if (options.productSnapshot || options.productSnapshotFile) {
          if (options.productSnapshotFile) {
            productSnapshotOutFile = path.resolve(projectRoot, options.productSnapshotFile);
            await fs.mkdir(path.dirname(productSnapshotOutFile), { recursive: true });
          } else {
            const productSnapshotDir = path.resolve(projectRoot, options.productSnapshot!);
            await fs.mkdir(productSnapshotDir, { recursive: true });
            productSnapshotOutFile = path.join(productSnapshotDir, 'product-metrics.v1.json');
          }
          await fs.writeFile(
            productSnapshotOutFile,
            `${JSON.stringify(productMetricsSnapshot, null, 2)}\n`,
            'utf8'
          );
        }

        if (options.json) {
          process.stdout.write(
            `${JSON.stringify(
              {
                cache: {
                  key: cacheKey,
                  enabled: cacheEnabled,
                  load_mode: effectiveLoadMode,
                  store_snapshot_cache_hit: storeSnapshotCacheHit,
                  context_index_cache_hit: contextIndexCacheHit,
                  retrieval_corpus_cache_hit: null,
                  semsearch_embedding_cache_hit: null,
                  derived_cache_eligible_reads: derivedCacheEligibleReads,
                  derived_cache_fallback_recomputes: derivedCacheFallbackRecomputes,
                  derived_recompute_rate:
                    derivedCacheEligibleReads > 0
                      ? derivedCacheFallbackRecomputes / derivedCacheEligibleReads
                      : 0
                },
                quality: {
                  review_backlog: {
                    today: review.today,
                    due_soon_window_days: review.due_soon_window_days,
                    total: review.summary.total,
                    overdue: review.summary.overdue,
                    due_soon: review.summary.due_soon,
                    ok: review.summary.ok
                  },
                  duplicates: duplicateSummary,
                  goal_doctor: {
                    ...goalDoctor.summary,
                    total_findings: goalDoctor.findings.length,
                    by_category: goalDoctorByCategory,
                    by_severity: goalDoctorBySeverity
                  }
                },
                product_metrics: productMetricsSnapshot,
                ...summary,
                ...(snapshotOutFile
                  ? {
                      adoption_snapshot: {
                        file: path.relative(projectRoot, snapshotOutFile).replaceAll('\\', '/')
                      }
                    }
                  : {}),
                ...(productSnapshotOutFile
                  ? {
                      product_metrics_snapshot: {
                        file: path
                          .relative(projectRoot, productSnapshotOutFile)
                          .replaceAll('\\', '/')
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

        const overdueLimit = Number.parseInt(options.overdue, 10);
        if (!Number.isFinite(overdueLimit) || overdueLimit <= 0) {
          process.stderr.write(
            `Invalid --overdue ${options.overdue}; expected a positive integer\n`
          );
          process.exitCode = 1;
          return;
        }

        process.stdout.write(`Metrics (today: ${summary.today})\n`);
        printCounts('Context units', summary.context.total, summary.context.by_validity);
        process.stdout.write(`Overdue context reviews: ${summary.context.overdue_reviews.count}\n`);
        process.stdout.write(
          `Review backlog: overdue=${review.summary.overdue}, due_soon=${review.summary.due_soon} (window=${review.due_soon_window_days}d)\n`
        );
        for (const unit of summary.context.overdue_reviews.units.slice(0, overdueLimit)) {
          const line = unit.statement.split(/\r?\n/)[0] ?? '';
          process.stdout.write(`- ${unit.id}: ${unit.days_overdue}d overdue - ${line}\n`);
        }
        printCounts('Goals', summary.goals.total, summary.goals.by_status);
        process.stdout.write(`Active goals: ${summary.goals.active}\n`);
        process.stdout.write(
          `Active goals missing related_context: ${summary.goals.active_missing_related_context}\n`
        );
        process.stdout.write(
          `Broken related_context links: ${summary.goals.broken_related_context_links}\n`
        );
        process.stdout.write(`Overdue linked context: ${summary.goals.linked_overdue_context}\n`);
        process.stdout.write(
          `Goal doctor findings: ${goalDoctor.findings.length} (broken_links=${goalDoctor.summary.active_broken_related_context_links}, missing_related_context=${goalDoctor.summary.active_missing_related_context})\n`
        );
        process.stdout.write(`Duplicate clusters: ${duplicateSummary.cluster_count}\n`);
        printCounts('Decisions', summary.decisions.total, summary.decisions.by_status);
        printCounts('Invariants', summary.invariants.total, summary.invariants.by_severity);
        printCounts('Components', summary.components.total, summary.components.by_status);
        printCounts('Iterations', summary.iterations.total, summary.iterations.by_status);
        if (summary.iterations.last_completed)
          process.stdout.write(`Last completed iteration: ${summary.iterations.last_completed}\n`);
        printCounts('Task sessions', summary.task_sessions.total, summary.task_sessions.by_status);
        process.stdout.write(
          `Task session completion rate: ${(summary.task_sessions.completion_rate * 100).toFixed(1)}%\n`
        );
        process.stdout.write(
          `Protocol compliance: plans=${summary.protocol_compliance.sessions_with_plan_summary}, sessions_with_events=${summary.protocol_compliance.sessions_with_protocol_events}, full_protocol_rate=${(summary.protocol_compliance.full_protocol_rate * 100).toFixed(1)}%\n`
        );
        const keyProtocolCoverage = ['invariants_checked', 'tests_run', 'session_closed']
          .map((eventType) => {
            const coverage = summary.protocol_compliance.event_session_coverage[eventType] ?? 0;
            return `${eventType}=${(coverage * 100).toFixed(1)}%`;
          })
          .join(', ');
        process.stdout.write(`Protocol event coverage: ${keyProtocolCoverage}\n`);
        if (summary.task_sessions.last_completed) {
          process.stdout.write(
            `Last completed task session: ${summary.task_sessions.last_completed}\n`
          );
        }
        printCounts(
          'Productivity events',
          summary.productivity.events,
          summary.productivity.by_type
        );
        if (summary.productivity.last_event_at) {
          process.stdout.write(`Last productivity event: ${summary.productivity.last_event_at}\n`);
        }
        if (summary.retrieval.feedback_events > 0) {
          process.stdout.write(
            `Retrieval feedback: ${summary.retrieval.feedback_events} events, acceptance=${(
              summary.retrieval.acceptance_rate * 100
            ).toFixed(1)}%\n`
          );
        }
        if (summary.agent_cost) {
          process.stdout.write(
            `Agent cost: runs=${summary.agent_cost.total_runs}, tokens=${summary.agent_cost.total_tokens}, estimated_cost_usd=${summary.agent_cost.estimated_cost_usd}, actual_cost_usd=${summary.agent_cost.actual_cost_usd}\n`
          );
          process.stdout.write(
            `Value scoreboard: tokens_saved=${summary.agent_cost.value_scoreboard.tokens_saved}, cost_avoided_usd=${summary.agent_cost.value_scoreboard.cost_avoided_usd}, cache_reuse_rate=${(summary.agent_cost.value_scoreboard.cache_reuse_rate * 100).toFixed(1)}%, failure_rate=${(summary.agent_cost.value_scoreboard.failure_rate * 100).toFixed(1)}%\n`
          );
        }
        process.stdout.write(
          `Product metrics: activated=${productMetricsSnapshot.activation.activated}, weekly_active=${productMetricsSnapshot.retention.weekly_active_repository}, duplicate_cluster_rate=${(productMetricsSnapshot.quality.duplicate_cluster_rate * 100).toFixed(1)}%\n`
        );

        if (summary.warnings.length > 0) {
          process.stdout.write('Warnings:\n');
          for (const w of summary.warnings) process.stdout.write(`- ${w}\n`);
        }
        if (snapshotOutFile) {
          process.stdout.write(
            `Adoption snapshot: ${path.relative(projectRoot, snapshotOutFile).replaceAll('\\', '/')}\n`
          );
        }
        if (productSnapshotOutFile) {
          process.stdout.write(
            `Product metrics snapshot: ${path
              .relative(projectRoot, productSnapshotOutFile)
              .replaceAll('\\', '/')}\n`
          );
        }
      }
    );

  return cmd;
}
