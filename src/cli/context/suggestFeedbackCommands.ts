import type { Command } from 'commander';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { ComponentStore } from '../../component-registry/componentStore.js';
import { fitAcceptanceModel, scoreAcceptancePrior } from '../../cognition/acceptanceModel.js';
import { ContextStore } from '../../context-engine/contextStore.js';
import {
  applyContextSuggestion,
  dismissContextSuggestion,
  generateContextSuggestionBatch,
  listContextSuggestions
} from '../../context-engine/contextSuggestion.js';
import {
  computeFeedbackAggregateMetrics,
  readRetrievalFeedbackEvents,
  recordRetrievalFeedback
} from '../../runtime/feedbackStore.js';
import { GoalStore } from '../../goal-tracker/goalStore.js';
import { resolveProjectLayout, resolvePathFromProjectRoot } from '../../runtime/projectLayout.js';
import {
  parsePositiveIntOrThrow,
  parseRetrievalStrategyOrThrow,
  parseSuggestionStatusOrThrow,
  resolveStoreRoot
} from './common.js';

export function registerContextSuggestFeedbackCommands(cmd: Command): void {
  const suggestCmd = cmd
    .command('suggest')
    .description('Generate proactive context suggestions from change signals')
    .option('--from-diff', 'Use git diff (staged + unstaged) instead of status')
    .option('--since <ref>', 'Use git diff from ref..HEAD')
    .option('--component <id...>', 'Restrict to component ids', [])
    .option('--dir <path>', 'Suggestion store dir (default: .cad/suggestions)')
    .option('--json', 'Output as JSON')
    .action(
      async (options: {
        fromDiff?: boolean;
        since?: string;
        component: string[];
        dir?: string;
        json?: boolean;
      }) => {
        const layout = await resolveProjectLayout();
        let componentLocations: Array<{ id: string; path: string }> = [];
        try {
          const components = await new ComponentStore({
            registryPath: path.join(layout.registriesRoot, 'component_registry.md')
          }).list();
          componentLocations = components.map((comp) => ({
            id: comp.id,
            path: comp.location.path
          }));
        } catch {
          componentLocations = [];
        }

        const suggestionsDir = options.dir
          ? resolvePathFromProjectRoot(layout.projectRoot, options.dir)
          : path.join(layout.cadRuntimeRoot, 'suggestions');
        const activeGoalRelatedContext = await new GoalStore({
          registryPath: path.join(layout.registriesRoot, 'goals_registry.md')
        })
          .list()
          .then((goals) =>
            [...new Set(goals.filter((goal) => goal.status === 'active').flatMap((goal) => goal.related_context))]
              .filter((id) => id.trim().length > 0)
              .sort((left, right) => left.localeCompare(right))
          )
          .catch(() => []);

        const batch = await generateContextSuggestionBatch({
          fromDiff: options.fromDiff ?? false,
          ...(options.since ? { since: options.since } : {}),
          ...(options.component.length > 0 ? { components: options.component } : {}),
          ...(componentLocations.length > 0 ? { componentLocations } : {}),
          suggestionsDir,
          activeGoalRelatedContext
        });

        if (options.json) {
          process.stdout.write(`${JSON.stringify(batch, null, 2)}\n`);
          return;
        }

        process.stdout.write(
          `Generated ${batch.suggestions.length} suggestion(s) from ${batch.signal.mode} signals\n`
        );
        for (const item of batch.suggestions) {
          process.stdout.write(`- ${item.id}\t${item.reason}\t${item.title}\n`);
        }
      }
    );

  suggestCmd
    .command('list')
    .description('List stored context suggestions')
    .option('--status <state>', 'Filter by status: open|applied|dismissed')
    .option('--dir <path>', 'Suggestion store dir (default: .cad/suggestions)')
    .option('--json', 'Output as JSON')
    .action(async (options: { status?: string; dir?: string; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const status = options.status ? parseSuggestionStatusOrThrow(options.status) : undefined;
      const suggestionsDir = options.dir
        ? resolvePathFromProjectRoot(layout.projectRoot, options.dir)
        : path.join(layout.cadRuntimeRoot, 'suggestions');
      const suggestions = await listContextSuggestions({
        projectRoot: layout.projectRoot,
        ...(status ? { status } : {}),
        suggestionsDir
      });
      if (options.json) {
        process.stdout.write(`${JSON.stringify(suggestions, null, 2)}\n`);
        return;
      }
      for (const item of suggestions) {
        process.stdout.write(`${item.id}\t${item.status}\t${item.reason}\t${item.title}\n`);
      }
    });

  suggestCmd
    .command('apply')
    .description('Apply a stored context suggestion and create a context unit')
    .argument('<id>', 'Suggestion id')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--dir <path>', 'Suggestion store dir (default: .cad/suggestions)')
    .option('--no-index', 'Do not regenerate Context/index.md')
    .option('--json', 'Output as JSON')
    .action(async (id: string, options: { root?: string; dir?: string; index?: boolean; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const storeRoot = resolveStoreRoot(layout, options.root);
      const suggestionsDir = options.dir
        ? resolvePathFromProjectRoot(layout.projectRoot, options.dir)
        : path.join(layout.cadRuntimeRoot, 'suggestions');
      const result = await applyContextSuggestion({
        id,
        projectRoot: layout.projectRoot,
        contextRoot: storeRoot,
        suggestionsDir,
        ...(options.index !== undefined ? { writeIndex: options.index } : {})
      });
      if (options.json) {
        process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
        return;
      }
      process.stdout.write(`Applied ${result.suggestion.id} -> ${result.applied.id}\n`);
    });

  suggestCmd
    .command('dismiss')
    .description('Dismiss a stored context suggestion')
    .argument('<id>', 'Suggestion id')
    .option('--reason <text>', 'Dismissal reason')
    .option('--dir <path>', 'Suggestion store dir (default: .cad/suggestions)')
    .option('--json', 'Output as JSON')
    .action(async (id: string, options: { reason?: string; dir?: string; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const suggestionsDir = options.dir
        ? resolvePathFromProjectRoot(layout.projectRoot, options.dir)
        : path.join(layout.cadRuntimeRoot, 'suggestions');
      const result = await dismissContextSuggestion({
        id,
        ...(options.reason ? { reason: options.reason } : {}),
        projectRoot: layout.projectRoot,
        suggestionsDir
      });
      if (options.json) {
        process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
        return;
      }
      process.stdout.write(`Dismissed ${result.id}\n`);
    });

  const feedbackCmd = cmd
    .command('feedback')
    .description('Capture retrieval feedback for adaptive profile tuning');

  feedbackCmd
    .command('add')
    .description('Record retrieval feedback event (accepted/rejected context ids)')
    .requiredOption('--task <text>', 'Task description')
    .option('--accepted <id...>', 'Accepted context ids', [])
    .option('--rejected <id...>', 'Rejected context ids', [])
    .option('--profile <name>', 'Profile used for retrieval')
    .option('--strategy <name>', 'Retrieval strategy: legacy|hybrid-v2|adaptive-v1|adaptive-v2')
    .option('--top-k <n>', 'Top-k used for evaluation')
    .option('--notes <text>', 'Optional notes')
    .option('--file <path>', 'Feedback JSONL path (default: .cad/feedback/events.jsonl)')
    .option('--json', 'Output as JSON')
    .action(
      async (options: {
        task: string;
        accepted: string[];
        rejected: string[];
        profile?: string;
        strategy?: string;
        topK?: string;
        notes?: string;
        file?: string;
        json?: boolean;
      }) => {
        if (options.accepted.length === 0 && options.rejected.length === 0) {
          throw new Error('At least one --accepted or --rejected id is required');
        }
        const layout = await resolveProjectLayout();
        const strategy = options.strategy ? parseRetrievalStrategyOrThrow(options.strategy) : undefined;
        const topK = options.topK ? parsePositiveIntOrThrow(options.topK, '--top-k') : undefined;
        const event = await recordRetrievalFeedback(
          {
            task: options.task,
            accepted_ids: options.accepted,
            rejected_ids: options.rejected,
            ...(options.profile ? { profile: options.profile } : {}),
            ...(strategy ? { strategy } : {}),
            ...(topK !== undefined ? { top_k: topK } : {}),
            ...(options.notes ? { notes: options.notes } : {})
          },
          {
            projectRoot: layout.projectRoot,
            ...(options.file ? { filePath: options.file } : {})
          }
        );
        if (options.json) {
          process.stdout.write(`${JSON.stringify(event, null, 2)}\n`);
          return;
        }
        process.stdout.write(`Recorded feedback event ${event.id}\n`);
      }
    );

  feedbackCmd
    .command('summary')
    .description('Summarize stored retrieval feedback events')
    .option('--file <path>', 'Feedback JSONL path (default: .cad/feedback/events.jsonl)')
    .option('--json', 'Output as JSON')
    .action(async (options: { file?: string; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const events = await readRetrievalFeedbackEvents({
        projectRoot: layout.projectRoot,
        ...(options.file ? { filePath: options.file } : {})
      });
      const summary = computeFeedbackAggregateMetrics(events);
      if (options.json) {
        process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
        return;
      }
      process.stdout.write(
        `Feedback events: ${summary.total_events}, acceptance: ${(summary.acceptance_rate * 100).toFixed(1)}%\n`
      );
    });

  feedbackCmd
    .command('eval')
    .description('Evaluate feedback calibration metrics (AUC-style outrank + Brier score)')
    .option('--file <path>', 'Feedback JSONL path (default: .cad/feedback/events.jsonl)')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--json', 'Output as JSON')
    .option('--out <path>', 'Write JSON report to file')
    .action(async (options: { file?: string; root?: string; json?: boolean; out?: string }) => {
      const layout = await resolveProjectLayout();
      const storeRoot = resolveStoreRoot(layout, options.root);
      const store = new ContextStore({ rootDir: storeRoot });
      const [events, units] = await Promise.all([
        readRetrievalFeedbackEvents({
          projectRoot: layout.projectRoot,
          ...(options.file ? { filePath: options.file } : {})
        }).catch(() => []),
        store.list()
      ]);

      const model = fitAcceptanceModel(
        events.map((event) => ({
          id: event.id,
          accepted_ids: event.accepted_ids,
          rejected_ids: event.rejected_ids
        })),
        units.map((unit) => ({
          id: unit.id,
          type: unit.type,
          components: unit.scope.components.map((component) => component.trim().toLowerCase()),
          tags: unit.tags.map((tag) => tag.trim().toLowerCase())
        }))
      );
      const unitById = new Map(units.map((unit) => [unit.id, unit]));

      let pairCount = 0;
      let pairWins = 0;
      let pairTies = 0;
      let brierCount = 0;
      let brierSum = 0;
      for (const event of events) {
        const acceptedScores = event.accepted_ids
          .map((id) => {
            const unit = unitById.get(id);
            if (!unit) return undefined;
            return scoreAcceptancePrior(model, {
              unitId: unit.id,
              unitType: unit.type,
              components: unit.scope.components.map((component) => component.trim().toLowerCase()),
              tags: unit.tags.map((tag) => tag.trim().toLowerCase())
            }).score;
          })
          .filter((score): score is number => score !== undefined);
        const rejectedScores = event.rejected_ids
          .map((id) => {
            const unit = unitById.get(id);
            if (!unit) return undefined;
            return scoreAcceptancePrior(model, {
              unitId: unit.id,
              unitType: unit.type,
              components: unit.scope.components.map((component) => component.trim().toLowerCase()),
              tags: unit.tags.map((tag) => tag.trim().toLowerCase())
            }).score;
          })
          .filter((score): score is number => score !== undefined);

        for (const accepted of acceptedScores) {
          const error = 1 - accepted;
          brierSum += error * error;
          brierCount += 1;
          for (const rejected of rejectedScores) {
            pairCount += 1;
            if (accepted > rejected) {
              pairWins += 1;
            } else if (accepted === rejected) {
              pairTies += 1;
            }
          }
        }
        for (const rejected of rejectedScores) {
          const error = 0 - rejected;
          brierSum += error * error;
          brierCount += 1;
        }
      }

      const auc = pairCount > 0 ? (pairWins + pairTies * 0.5) / pairCount : 0;
      const brier = brierCount > 0 ? brierSum / brierCount : 0;
      const report = {
        version: 'feedback-calibration-eval.v1',
        generated_at: new Date().toISOString(),
        feedback_file: options.file ?? '.cad/feedback/events.jsonl',
        events: events.length,
        units: units.length,
        metrics: {
          auc_accepted_outranks_rejected: Number(auc.toFixed(8)),
          brier_score: Number(brier.toFixed(8)),
          pair_count: pairCount,
          pair_wins: pairWins,
          pair_ties: pairTies,
          observations: brierCount
        },
        model: {
          inputs_sha256: model.inputs_sha256,
          global_mean: model.global.mean,
          totals: model.totals
        }
      };

      if (options.out) {
        const outPath = resolvePathFromProjectRoot(layout.projectRoot, options.out);
        await fs.mkdir(path.dirname(outPath), { recursive: true });
        await fs.writeFile(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
      }

      if (options.json) {
        process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
        return;
      }
      process.stdout.write(
        `Feedback eval: events=${events.length}, auc=${report.metrics.auc_accepted_outranks_rejected.toFixed(4)}, brier=${report.metrics.brier_score.toFixed(4)}\n`
      );
      if (options.out) {
        process.stdout.write(`Wrote ${options.out}\n`);
      }
    });
}
