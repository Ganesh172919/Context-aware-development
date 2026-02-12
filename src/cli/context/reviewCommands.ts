import type { Command } from 'commander';
import process from 'node:process';
import { ContextStore } from '../../context-engine/contextStore.js';
import { applyContextReviewMark, computeContextReview } from '../../context-engine/contextReview.js';
import { resolveProjectLayout } from '../../runtime/projectLayout.js';
import {
  parsePositiveIntOrThrow,
  parseYyyyMmDdOrThrow,
  resolveStoreRoot,
  summarize,
  todayYyyyMmDd,
  writeIndex
} from './common.js';

export function registerContextReviewCommands(cmd: Command): void {
  const reviewCmd = cmd
    .command('review')
    .description('Review cadence workflows for context units');

  reviewCmd
    .command('due')
    .description('List context units that are due or overdue for review')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--today <date>', 'Today date override (YYYY-MM-DD)')
    .option('--limit <n>', 'Maximum due entries to output')
    .option('--include-deprecated', 'Include deprecated context units')
    .option('--json', 'Output as JSON')
    .action(
      async (options: {
        root?: string;
        today?: string;
        limit?: string;
        includeDeprecated?: boolean;
        json?: boolean;
      }) => {
        const layout = await resolveProjectLayout();
        const storeRoot = resolveStoreRoot(layout, options.root);
        const today = options.today ? parseYyyyMmDdOrThrow(options.today, '--today') : todayYyyyMmDd();
        const store = new ContextStore({ rootDir: storeRoot });
        const units = await store.list();
        const report = computeContextReview(units, {
          today,
          includeDeprecated: options.includeDeprecated ?? false
        });
        const limit = options.limit ? parsePositiveIntOrThrow(options.limit, '--limit') : undefined;
        const due = limit ? report.due.slice(0, limit) : report.due;

        if (options.json) {
          process.stdout.write(
            `${JSON.stringify(
              {
                today: report.today,
                due_soon_window_days: report.due_soon_window_days,
                summary: report.summary,
                due_total: report.due.length,
                due
              },
              null,
              2
            )}\n`
          );
          return;
        }

        process.stdout.write(
          `Review due: ${due.length}/${report.due.length} entries (today=${today}, overdue=${report.summary.overdue})\n`
        );
        for (const entry of due) {
          process.stdout.write(
            `${entry.id}\t${entry.days_overdue}d_overdue\tdue=${entry.due_on}\t${entry.type}\t${entry.scope_level}\t${summarize(entry.statement, 120)}\n`
          );
        }
      }
    );

  reviewCmd
    .command('mark')
    .description('Mark one or more context units as reviewed')
    .argument('<id...>', 'Context unit ids')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--today <date>', 'Review date to record (YYYY-MM-DD)')
    .option('--state <state>', 'Optional validity state override: confirmed|needs_confirmation')
    .option('--review-interval-days <n>', 'Optional review interval override')
    .option('--dry-run', 'Preview updates without writing')
    .option('--no-index', 'Do not regenerate Context/index.md')
    .option('--json', 'Output as JSON')
    .action(
      async (
        ids: string[],
        options: {
          root?: string;
          today?: string;
          state?: string;
          reviewIntervalDays?: string;
          dryRun?: boolean;
          index?: boolean;
          json?: boolean;
        }
      ) => {
        const requestedIds = [...new Set(ids.map((id) => id.trim()).filter(Boolean))].sort((a, b) =>
          a.localeCompare(b)
        );
        if (requestedIds.length === 0) {
          throw new Error('At least one context id is required');
        }
        const today = options.today ? parseYyyyMmDdOrThrow(options.today, '--today') : todayYyyyMmDd();
        const state = options.state?.trim().toLowerCase();
        if (state && state !== 'confirmed' && state !== 'needs_confirmation') {
          throw new Error(`Invalid --state ${options.state}; expected confirmed|needs_confirmation`);
        }
        const reviewState = state === 'confirmed' || state === 'needs_confirmation' ? state : undefined;
        const reviewIntervalDays = options.reviewIntervalDays
          ? parsePositiveIntOrThrow(options.reviewIntervalDays, '--review-interval-days')
          : undefined;

        const layout = await resolveProjectLayout();
        const storeRoot = resolveStoreRoot(layout, options.root);
        const store = new ContextStore({ rootDir: storeRoot });
        const units = await store.list();
        const unitById = new Map(units.map((unit) => [unit.id, unit]));
        const missing = requestedIds.filter((id) => !unitById.has(id));
        if (missing.length > 0) {
          throw new Error(`Context ids not found: ${missing.join(', ')}`);
        }

        const planned = requestedIds.map((id) => {
          const current = unitById.get(id);
          if (!current) {
            throw new Error(`Context id not found after preflight: ${id}`);
          }
          const next = applyContextReviewMark(current, today, {
            ...(reviewState ? { state: reviewState } : {}),
            ...(reviewIntervalDays !== undefined ? { reviewIntervalDays } : {})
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
              reviewed: next.validity.reviewed,
              last_reviewed: next.last_reviewed,
              state: next.validity.state,
              review_interval_days: next.validity.review_interval_days
            },
            draft: next
          };
        });

        if (!options.dryRun) {
          for (const item of planned) {
            await store.update(item.id, item.draft);
          }
          if (options.index !== false) {
            await writeIndex(storeRoot);
          }
        }

        const payload = {
          today,
          dry_run: options.dryRun ?? false,
          updated_count: planned.length,
          updated: planned.map((item) => ({
            id: item.id,
            previous: item.previous,
            next: item.next
          })),
          index_regenerated: options.dryRun ? false : options.index !== false
        };

        if (options.json) {
          process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
          return;
        }

        if (options.dryRun) {
          process.stdout.write(`Dry run: ${planned.length} context unit(s) would be updated.\n`);
        } else {
          process.stdout.write(`Updated ${planned.length} context unit(s).\n`);
        }
        for (const item of planned) {
          process.stdout.write(
            `- ${item.id}: reviewed ${item.previous.reviewed} -> ${item.next.reviewed}, interval ${item.previous.review_interval_days} -> ${item.next.review_interval_days}, state ${item.previous.state} -> ${item.next.state}\n`
          );
        }
      }
    );

  reviewCmd
    .command('stats')
    .description('Summarize context review status buckets')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--today <date>', 'Today date override (YYYY-MM-DD)')
    .option('--include-deprecated', 'Include deprecated context units')
    .option('--json', 'Output as JSON')
    .action(async (options: { root?: string; today?: string; includeDeprecated?: boolean; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const storeRoot = resolveStoreRoot(layout, options.root);
      const today = options.today ? parseYyyyMmDdOrThrow(options.today, '--today') : todayYyyyMmDd();
      const store = new ContextStore({ rootDir: storeRoot });
      const units = await store.list();
      const report = computeContextReview(units, {
        today,
        includeDeprecated: options.includeDeprecated ?? false
      });
      const dueSoon = report.entries
        .filter((entry) => entry.bucket === 'due_soon')
        .slice()
        .sort((a, b) => a.days_until_due - b.days_until_due || a.id.localeCompare(b.id));

      if (options.json) {
        process.stdout.write(
          `${JSON.stringify(
            {
              today: report.today,
              due_soon_window_days: report.due_soon_window_days,
              summary: report.summary,
              due_count: report.due.length,
              due_soon: dueSoon
            },
            null,
            2
          )}\n`
        );
        return;
      }

      process.stdout.write(`Review stats (today=${today})\n`);
      process.stdout.write(`- total: ${report.summary.total}\n`);
      process.stdout.write(`- overdue: ${report.summary.overdue}\n`);
      process.stdout.write(`- due_soon: ${report.summary.due_soon}\n`);
      process.stdout.write(`- ok: ${report.summary.ok}\n`);
      const byType = Object.entries(report.summary.by_type).sort((a, b) => a[0].localeCompare(b[0]));
      if (byType.length > 0) {
        process.stdout.write(`By type: ${byType.map(([k, v]) => `${k}:${v}`).join(', ')}\n`);
      }
      const byScope = Object.entries(report.summary.by_scope_level).sort((a, b) =>
        a[0].localeCompare(b[0])
      );
      if (byScope.length > 0) {
        process.stdout.write(`By scope: ${byScope.map(([k, v]) => `${k}:${v}`).join(', ')}\n`);
      }
    });
}
