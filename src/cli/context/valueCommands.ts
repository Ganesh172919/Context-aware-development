import type { Command } from 'commander';
import path from 'node:path';
import process from 'node:process';
import { ContextStore } from '../../context-engine/contextStore.js';
import { buildContextPortfolioReport, computeContextValueScores } from '../../context-engine/contextValue.js';
import { GoalStore } from '../../goal-tracker/goalStore.js';
import { readRetrievalFeedbackEvents } from '../../runtime/feedbackStore.js';
import { resolveProjectLayout, resolvePathFromProjectRoot } from '../../runtime/projectLayout.js';
import {
  parsePositiveIntOrThrow,
  parseYyyyMmDdOrThrow,
  resolveStoreRoot,
  todayYyyyMmDd
} from './common.js';

export function registerContextValueCommands(cmd: Command): void {
  cmd
    .command('score')
    .description('Compute deterministic per-unit context value scores')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--today <date>', 'Today date override (YYYY-MM-DD)')
    .option('--goal-file <path>', 'Goals registry path override')
    .option('--feedback-file <path>', 'Feedback JSONL path (default: .cad/feedback/events.jsonl)')
    .option('--limit <n>', 'Maximum scored units to output', '20')
    .option('--json', 'Output as JSON')
    .action(
      async (options: {
        root?: string;
        today?: string;
        goalFile?: string;
        feedbackFile?: string;
        limit: string;
        json?: boolean;
      }) => {
        const layout = await resolveProjectLayout();
        const storeRoot = resolveStoreRoot(layout, options.root);
        const today = options.today ? parseYyyyMmDdOrThrow(options.today, '--today') : todayYyyyMmDd();
        const limit = parsePositiveIntOrThrow(options.limit, '--limit');
        const units = await new ContextStore({ rootDir: storeRoot }).list();

        const feedbackEvents = await readRetrievalFeedbackEvents({
          projectRoot: layout.projectRoot,
          ...(options.feedbackFile ? { filePath: options.feedbackFile } : {})
        }).catch(() => []);
        const goalsPath = options.goalFile
          ? resolvePathFromProjectRoot(layout.projectRoot, options.goalFile)
          : path.join(layout.registriesRoot, 'goals_registry.md');
        const goals = await new GoalStore({ registryPath: goalsPath }).list().catch(() => []);
        const activeGoals = goals
          .filter((goal) => goal.status === 'active')
          .map((goal) => ({ id: goal.id, related_context: goal.related_context }));

        const report = computeContextValueScores({
          units,
          feedbackEvents,
          activeGoals,
          today
        });
        const scoredUnits = report.scored_units.slice(0, limit);

        if (options.json) {
          process.stdout.write(
            `${JSON.stringify(
              {
                today: report.today,
                total_units: report.total_units,
                feedback_events: report.feedback_events,
                active_goal_count: report.active_goal_count,
                scored_total: report.scored_units.length,
                scored_units: scoredUnits
              },
              null,
              2
            )}\n`
          );
          return;
        }

        process.stdout.write(
          `Context value scores: ${scoredUnits.length}/${report.scored_units.length} units (today=${today})\n`
        );
        for (const entry of scoredUnits) {
          process.stdout.write(
            `${entry.id}\tscore=${entry.value_score.toFixed(3)}\taccepted=${entry.breakdown.accepted_feedback_count}\tgoal_links=${entry.breakdown.active_goal_links}\toverdue=${entry.breakdown.days_overdue}\n`
          );
        }
      }
    );

  cmd
    .command('portfolio')
    .description('Summarize context portfolio value and maintenance priorities')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--today <date>', 'Today date override (YYYY-MM-DD)')
    .option('--goal-file <path>', 'Goals registry path override')
    .option('--feedback-file <path>', 'Feedback JSONL path (default: .cad/feedback/events.jsonl)')
    .option('--top <n>', 'Top-N cutoff for portfolio sections', '10')
    .option('--json', 'Output as JSON')
    .action(
      async (options: {
        root?: string;
        today?: string;
        goalFile?: string;
        feedbackFile?: string;
        top: string;
        json?: boolean;
      }) => {
        const layout = await resolveProjectLayout();
        const storeRoot = resolveStoreRoot(layout, options.root);
        const today = options.today ? parseYyyyMmDdOrThrow(options.today, '--today') : todayYyyyMmDd();
        const topN = parsePositiveIntOrThrow(options.top, '--top');
        const units = await new ContextStore({ rootDir: storeRoot }).list();

        const feedbackEvents = await readRetrievalFeedbackEvents({
          projectRoot: layout.projectRoot,
          ...(options.feedbackFile ? { filePath: options.feedbackFile } : {})
        }).catch(() => []);
        const goalsPath = options.goalFile
          ? resolvePathFromProjectRoot(layout.projectRoot, options.goalFile)
          : path.join(layout.registriesRoot, 'goals_registry.md');
        const goals = await new GoalStore({ registryPath: goalsPath }).list().catch(() => []);
        const activeGoals = goals
          .filter((goal) => goal.status === 'active')
          .map((goal) => ({ id: goal.id, related_context: goal.related_context }));

        const report = buildContextPortfolioReport({
          units,
          feedbackEvents,
          activeGoals,
          today,
          topN
        });

        if (options.json) {
          process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
          return;
        }

        process.stdout.write(`Context portfolio (today=${today})\n`);
        process.stdout.write(
          `- units=${report.summary.total_units}, active_goals=${report.summary.active_goal_count}, feedback_events=${report.summary.feedback_events}\n`
        );
        process.stdout.write(
          `- review_backlog overdue=${report.summary.overdue_reviews}, due_soon=${report.summary.due_soon_reviews}\n`
        );
        process.stdout.write(`Top value units:\n`);
        for (const entry of report.top_value_units) {
          process.stdout.write(
            `- ${entry.id}: score=${entry.value_score.toFixed(3)}, accepted=${entry.breakdown.accepted_feedback_count}, goal_links=${entry.breakdown.active_goal_links}\n`
          );
        }
        process.stdout.write(`Low value / high maintenance:\n`);
        if (report.low_value_high_maintenance.length === 0) {
          process.stdout.write('- none\n');
        } else {
          for (const entry of report.low_value_high_maintenance) {
            process.stdout.write(
              `- ${entry.id}: score=${entry.value_score.toFixed(3)}, overdue=${entry.breakdown.days_overdue}, accepted=${entry.breakdown.accepted_feedback_count}\n`
            );
          }
        }
        if (report.duplicate_clusters.length > 0) {
          process.stdout.write('Duplicate clusters:\n');
          for (const cluster of report.duplicate_clusters) {
            process.stdout.write(`- ${cluster.ids.join(', ')}\n`);
          }
        }
      }
    );
}
