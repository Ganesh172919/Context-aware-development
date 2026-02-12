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
import { computeMetricsSummary } from '../analytics/metrics.js';
import { buildAdoptionSnapshot } from '../analytics/adoptionSnapshot.js';
import type { ContextUnit } from '../context-engine/contextUnitSchema.js';
import type { ContextCompiledIndexUnit } from '../context-engine/indexRenderer.js';
import { readRetrievalFeedbackEvents } from '../runtime/feedbackStore.js';
import { listTaskSessions, readProductivityEvents } from '../runtime/taskSession.js';
import { GoalStore } from '../goal-tracker/goalStore.js';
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

function toContextUnitFromCompiledIndex(entry: ContextCompiledIndexUnit): ContextUnit {
  return {
    id: entry.id,
    type: entry.type,
    scope: {
      level: entry.scope.level as ContextUnit['scope']['level'],
      components: [...entry.scope.components],
      applies_to: [...entry.scope.applies_to],
      temporal: entry.scope.temporal as ContextUnit['scope']['temporal']
    },
    statement: entry.statement,
    rationale: entry.rationale,
    source: { origin: 'repository', references: [] },
    evidence: { kind: 'paraphrase', details: '' },
    validity: {
      state: entry.validity.state as ContextUnit['validity']['state'],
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
    .option('--sessions-dir <path>', 'Task session directory (default: .cad/task-sessions)')
    .option(
      '--analytics-file <path>',
      'Productivity events JSONL file (default: .cad/analytics/events.jsonl)'
    )
    .option(
      '--feedback-file <path>',
      'Retrieval feedback JSONL file (default: .cad/feedback/events.jsonl)'
    )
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
        sessionsDir?: string;
        analyticsFile?: string;
        feedbackFile?: string;
        includeDeprecatedContext?: boolean;
        loadMode: string;
        cache?: boolean;
      }) => {
        if (options.snapshot && options.snapshotFile) {
          process.stderr.write('Provide either --snapshot <dir> or --snapshot-file <file>, not both.\n');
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
              context_units: ContextUnit[];
              goals: Awaited<ReturnType<GoalStore['list']>>;
              decisions: Awaited<ReturnType<DecisionHistoryStore['list']>>;
              invariants: Awaited<ReturnType<InvariantStore['list']>>;
              components: Awaited<ReturnType<ComponentStore['list']>>;
              iterations: Awaited<ReturnType<IterationStore['list']>>;
            }
          | undefined;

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
            throw new Error(
              `Context index cache miss for key ${fingerprinted.key}. Rebuild with "cad ctx cache warm --index --include-deprecated".`
            );
          }
          contextIndexCacheHit = true;
          const contextUnits = indexLoaded.units.map((entry) => toContextUnitFromCompiledIndex(entry));

          const [goals, decisions, invariants, components, iterations] = await Promise.all([
            new GoalStore({ registryPath: path.join(layout.registriesRoot, 'goals_registry.md') }).list(),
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
        } else {
          const storeSnapshotResult = await loadStoreSnapshot({
            projectRoot,
            ...(layout.manifest ? { storeRoots: layout.manifest.stores } : {})
          });
          storeSnapshotCacheHit = storeSnapshotResult.cacheHit;
          cacheKey = resolveContextCacheKey(storeSnapshotResult.snapshot.fingerprints);
          payload = storeSnapshotResult.snapshot.payload;
        }

        if (!payload) {
          throw new Error('Unable to load metrics payload');
        }

        const [feedbackEvents, taskSessions, productivityEvents] = await Promise.all([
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
          }).catch(() => [])
        ]);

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
          include_deprecated_context: options.includeDeprecatedContext ?? false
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
                ...summary,
                ...(snapshotOutFile
                  ? {
                      adoption_snapshot: {
                        file: path.relative(projectRoot, snapshotOutFile).replaceAll('\\', '/')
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
        process.stdout.write(
          `Overdue linked context: ${summary.goals.linked_overdue_context}\n`
        );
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

        if (summary.warnings.length > 0) {
          process.stdout.write('Warnings:\n');
          for (const w of summary.warnings) process.stdout.write(`- ${w}\n`);
        }
        if (snapshotOutFile) {
          process.stdout.write(
            `Adoption snapshot: ${path.relative(projectRoot, snapshotOutFile).replaceAll('\\', '/')}\n`
          );
        }
      }
    );

  return cmd;
}
