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
import { ComponentStore } from '../component-registry/componentStore.js';
import { ContextStore } from '../context-engine/contextStore.js';
import { DecisionHistoryStore } from '../decision-recorder/decisionHistoryStore.js';
import { GoalStore } from '../goal-tracker/goalStore.js';
import { InvariantStore } from '../invariant-guardian/invariantStore.js';
import { IterationStore } from '../iteration-memory/iterationStore.js';
import { computeMetricsSummary } from '../analytics/metrics.js';
import { buildAdoptionSnapshot } from '../analytics/adoptionSnapshot.js';
import { readRetrievalFeedbackEvents } from '../runtime/feedbackStore.js';
import { listTaskSessions, readProductivityEvents } from '../runtime/taskSession.js';

function printCounts(label: string, total: number, by: Record<string, number>): void {
  const parts = Object.entries(by)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([k, v]) => `${k}:${v}`);
  process.stdout.write(`${label}: ${total}${parts.length > 0 ? ` (${parts.join(', ')})` : ''}\n`);
}

export function createMetricsCommands(): Command {
  const cmd = new Command('metrics')
    .alias('stats')
    .description('Analytics / observability (local metrics)');

  cmd
    .option('--json', 'Output as JSON')
    .option('--project-root <path>', 'Project root (default: current working directory)')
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
    .action(
      async (options: {
        json?: boolean;
        projectRoot?: string;
        today?: string;
        overdue: string;
        snapshot?: string;
        snapshotFile?: string;
        sessionsDir?: string;
        analyticsFile?: string;
        feedbackFile?: string;
        includeDeprecatedContext?: boolean;
      }) => {
        if (options.snapshot && options.snapshotFile) {
          process.stderr.write('Provide either --snapshot <dir> or --snapshot-file <file>, not both.\n');
          process.exitCode = 1;
          return;
        }

        const projectRoot = path.resolve(options.projectRoot ?? process.cwd());
        const ctxStore = new ContextStore({ rootDir: path.resolve(projectRoot, 'Context') });
        const goalStore = new GoalStore({
          registryPath: path.resolve(
            projectRoot,
            'agent-cognition-research/registries/goals_registry.md'
          )
        });
        const decisionStore = new DecisionHistoryStore({
          historyPath: path.resolve(
            projectRoot,
            'agent-cognition-research/registries/decision_history.md'
          )
        });
        const invariantStore = new InvariantStore({
          registryPath: path.resolve(
            projectRoot,
            'agent-cognition-research/registries/invariants_registry.md'
          )
        });
        const componentStore = new ComponentStore({
          registryPath: path.resolve(
            projectRoot,
            'agent-cognition-research/registries/component_registry.md'
          )
        });
        const iterationStore = new IterationStore({
          rootDir: path.resolve(projectRoot, 'Iterations')
        });

        const [
          contextUnits,
          goals,
          decisions,
          invariants,
          components,
          iterations,
          feedbackEvents,
          taskSessions,
          productivityEvents
        ] = await Promise.all([
          ctxStore.list(),
          goalStore.list(),
          decisionStore.list(),
          invariantStore.list(),
          componentStore.list(),
          iterationStore.list(),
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
          context_units: contextUnits,
          goals,
          decisions,
          invariants,
          components,
          iterations,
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
            iterations,
            sessions: taskSessions,
            feedbackEvents,
            productivityEvents,
            paths: {
              iterationsRoot: path.resolve(projectRoot, 'Iterations'),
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
