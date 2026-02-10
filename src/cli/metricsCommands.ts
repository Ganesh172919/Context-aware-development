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
import path from 'node:path';
import process from 'node:process';
import { ComponentStore } from '../component-registry/componentStore.js';
import { ContextStore } from '../context-engine/contextStore.js';
import { DecisionHistoryStore } from '../decision-recorder/decisionHistoryStore.js';
import { GoalStore } from '../goal-tracker/goalStore.js';
import { InvariantStore } from '../invariant-guardian/invariantStore.js';
import { IterationStore } from '../iteration-memory/iterationStore.js';
import { computeMetricsSummary } from '../analytics/metrics.js';
import { readRetrievalFeedbackEvents } from '../runtime/feedbackStore.js';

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
    .option('--today <date>', 'Override today (YYYY-MM-DD) for staleness metrics')
    .option('--overdue <n>', 'Max overdue context units to list (text output)', '10')
    .option(
      '--include-deprecated-context',
      'Include deprecated context units in review-overdue calculation'
    )
    .action(
      async (options: {
        json?: boolean;
        today?: string;
        overdue: string;
        includeDeprecatedContext?: boolean;
      }) => {
        const ctxStore = new ContextStore({ rootDir: path.resolve(process.cwd(), 'Context') });
        const goalStore = new GoalStore();
        const decisionStore = new DecisionHistoryStore();
        const invariantStore = new InvariantStore();
        const componentStore = new ComponentStore();
        const iterationStore = new IterationStore();

        const [contextUnits, goals, decisions, invariants, components, iterations, feedbackEvents] =
          await Promise.all([
            ctxStore.list(),
            goalStore.list(),
            decisionStore.list(),
            invariantStore.list(),
            componentStore.list(),
            iterationStore.list(),
            readRetrievalFeedbackEvents().catch(() => [])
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
          include_deprecated_context: options.includeDeprecatedContext ?? false
        });

        if (options.json) {
          process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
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
      }
    );

  return cmd;
}
