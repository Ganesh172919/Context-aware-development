import { Command } from 'commander';
import process from 'node:process';
import { listLocalRuns } from '../agent/localAgent.js';
import { readRunOptimizationReport, readRunTrace } from '../agent/runStore.js';
import { resolveProjectLayout } from '../runtime/projectLayout.js';
import {
  listRecommendationQueue,
  updateRecommendationStatus
} from '../runtime/recommendationQueue.js';
import { readAgentSession } from '../telemetry/agentSession.js';
import { writeJson } from './cloudV2Common.js';
import {
  color,
  formatPercent,
  renderBar,
  renderKeyValueRows,
  severityTone,
  toneByBudgetStatus
} from './tty.js';

type ComparableRecord = {
  id: string;
  kind: 'run' | 'session';
  provider: string;
  model: string;
  total_tokens: number;
  cached_tokens: number;
  tool_definition_tokens: number;
  mcp_output_tokens: number;
  subagent_count: number;
  budget_status?: 'within_budget' | 'near_budget' | 'over_budget' | 'unknown';
  risk_level?: 'low' | 'medium' | 'high';
  savings_tokens?: number;
  savings_usd?: number;
  recommendations: string[];
};

async function resolveComparableRecord(
  projectRoot: string,
  id: string
): Promise<ComparableRecord | null> {
  const trace = await readRunTrace(projectRoot, id);
  if (trace) {
    return {
      id,
      kind: 'run',
      provider: trace.llm.provider ?? 'unknown',
      model: trace.llm.model,
      total_tokens:
        trace.prompt.token_usage.actual_total_tokens ??
        trace.prompt.token_usage.estimated_total_tokens,
      cached_tokens: trace.prompt.cached_tokens,
      tool_definition_tokens: trace.prompt.tool_definition_tokens,
      mcp_output_tokens: trace.prompt.mcp_output_tokens,
      subagent_count: trace.execution?.subagent_count ?? 0,
      budget_status: trace.cost.budget_status,
      risk_level: trace.optimization.risk_level,
      savings_tokens: trace.optimization.savings_opportunity.tokens,
      savings_usd: trace.optimization.savings_opportunity.usd,
      recommendations: trace.optimization.recommendations.map((item) => item.title)
    };
  }

  const session = await readAgentSession(projectRoot, id);
  if (!session) return null;
  return {
    id,
    kind: 'session',
    provider: session.provider ?? session.source_type,
    model: session.model ?? 'unknown',
    total_tokens: session.token_usage.total_tokens,
    cached_tokens: session.token_usage.cached_tokens,
    tool_definition_tokens: session.token_usage.tool_definition_tokens,
    mcp_output_tokens: session.token_usage.mcp_output_tokens,
    subagent_count: session.subagent_count,
    ...(session.savings_tokens !== undefined ? { savings_tokens: session.savings_tokens } : {}),
    ...(session.savings_usd !== undefined ? { savings_usd: session.savings_usd } : {}),
    recommendations: session.recommendations
  };
}

function formatDelta(current: number, previous: number): string {
  const delta = current - previous;
  const sign = delta > 0 ? '+' : '';
  return `${sign}${delta}`;
}

function printHumanReport(
  runId: string,
  trace: NonNullable<Awaited<ReturnType<typeof readRunTrace>>>,
  report: NonNullable<
    | Awaited<ReturnType<typeof readRunOptimizationReport>>
    | NonNullable<Awaited<ReturnType<typeof readRunTrace>>>['optimization']
  >
): void {
  const totalTokens =
    trace.prompt.token_usage.actual_total_tokens ?? trace.prompt.token_usage.estimated_total_tokens;
  const budgetTokens = Math.max(1, trace.retrieval.tokens_budget);
  process.stdout.write(`${color('Optimization Report', 'bold')}\n`);
  process.stdout.write(
    `${renderKeyValueRows([
      ['run_id', runId],
      ['model', `${trace.llm.provider ?? 'auto'}:${trace.llm.model}`],
      ['risk', color(report.risk_level.toUpperCase(), severityTone(report.risk_level))],
      ['recommended_profile', report.recommended_profile],
      ['savings_tokens', String(report.savings_opportunity.tokens)],
      ['savings_usd', String(report.savings_opportunity.usd)]
    ])}\n\n`
  );
  process.stdout.write(
    `budget ${renderBar({ value: totalTokens, total: budgetTokens })} ${totalTokens}/${budgetTokens} ${color(trace.cost.budget_status, toneByBudgetStatus(trace.cost.budget_status))}\n`
  );
  process.stdout.write(
    `cached/tool/mcp/subagents: ${trace.prompt.cached_tokens}/${trace.prompt.tool_definition_tokens}/${trace.prompt.mcp_output_tokens}/${trace.execution?.subagent_count ?? 0}\n`
  );
  if (report.provider_cache_hint) {
    process.stdout.write(`cache_hint: ${report.provider_cache_hint.summary}\n`);
  }
  process.stdout.write('\nwaste_drivers:\n');
  for (const driver of report.waste_drivers) {
    process.stdout.write(
      `- ${driver.label}: ${driver.tokens} tokens (${formatPercent(driver.share)})\n`
    );
  }
  process.stdout.write('\nrecommendations:\n');
  for (const recommendation of report.recommendations) {
    process.stdout.write(
      `- ${recommendation.title} [${recommendation.impact}] tokens=${recommendation.estimated_token_savings} usd=${recommendation.estimated_cost_savings_usd}\n`
    );
  }
}

export function createOptimizeCommands(): Command {
  const cmd = new Command('optimize').description(
    'Analyze local runs and imported sessions for token waste and optimization opportunities'
  );

  cmd
    .command('report')
    .description('Read the optimization report for a local agent run')
    .option('--id <runId>', 'Local run id (defaults to the latest local run)')
    .option('--json', 'Output as JSON')
    .action(async (options: { id?: string; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      let runId = options.id?.trim();
      if (!runId) {
        const latest = (await listLocalRuns(layout.projectRoot))[0];
        if (!latest) {
          throw new Error('No local runs found. Execute `cad agent local run` first.');
        }
        runId = latest.id;
      }

      const [optimization, trace] = await Promise.all([
        readRunOptimizationReport(layout.projectRoot, runId),
        readRunTrace(layout.projectRoot, runId)
      ]);
      const report = optimization ?? trace?.optimization ?? null;
      if (!report || !trace) {
        throw new Error(
          `Optimization artifact not found for ${runId}. Re-run with a version that emits local optimization artifacts.`
        );
      }

      if (options.json) {
        writeJson({
          run_id: runId,
          report,
          trace_summary: {
            model: trace.llm.model,
            provider: trace.llm.provider,
            estimated_total_tokens: trace.prompt.token_usage.estimated_total_tokens,
            actual_total_tokens: trace.prompt.token_usage.actual_total_tokens,
            cached_tokens: trace.prompt.cached_tokens,
            tool_definition_tokens: trace.prompt.tool_definition_tokens,
            mcp_output_tokens: trace.prompt.mcp_output_tokens,
            subagent_count: trace.execution?.subagent_count ?? 0,
            budget_status: trace.cost.budget_status
          }
        });
        return;
      }

      printHumanReport(runId, trace, report);
    });

  cmd
    .command('compare')
    .description('Compare two local runs or imported sessions')
    .option('--before <id>', 'Baseline run/session id')
    .option('--after <id>', 'Candidate run/session id')
    .option('--json', 'Output as JSON')
    .action(async (options: { before?: string; after?: string; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      let beforeId = options.before?.trim();
      let afterId = options.after?.trim();

      if (!beforeId || !afterId) {
        const runs = await listLocalRuns(layout.projectRoot);
        if (runs.length < 2) {
          throw new Error('Need at least two local runs or explicit --before/--after ids.');
        }
        beforeId ??= runs[1]?.id;
        afterId ??= runs[0]?.id;
      }

      if (!beforeId || !afterId) {
        throw new Error('Need explicit before/after ids.');
      }

      const [before, after] = await Promise.all([
        resolveComparableRecord(layout.projectRoot, beforeId),
        resolveComparableRecord(layout.projectRoot, afterId)
      ]);
      if (!before) throw new Error(`Unknown run/session id: ${beforeId}`);
      if (!after) throw new Error(`Unknown run/session id: ${afterId}`);

      const comparison = {
        before,
        after,
        delta: {
          total_tokens: after.total_tokens - before.total_tokens,
          cached_tokens: after.cached_tokens - before.cached_tokens,
          tool_definition_tokens: after.tool_definition_tokens - before.tool_definition_tokens,
          mcp_output_tokens: after.mcp_output_tokens - before.mcp_output_tokens,
          subagent_count: after.subagent_count - before.subagent_count,
          savings_tokens: (after.savings_tokens ?? 0) - (before.savings_tokens ?? 0),
          savings_usd: Number(
            ((after.savings_usd ?? 0) - (before.savings_usd ?? 0) || 0).toFixed(5)
          )
        }
      };

      if (options.json) {
        writeJson(comparison);
        return;
      }

      process.stdout.write(`${color('Optimization Compare', 'bold')}\n`);
      process.stdout.write(
        `before: ${before.id} (${before.kind}) ${before.provider}:${before.model}\n`
      );
      process.stdout.write(
        `after : ${after.id} (${after.kind}) ${after.provider}:${after.model}\n\n`
      );
      process.stdout.write(
        `${renderKeyValueRows([
          [
            'total_tokens',
            `${before.total_tokens} -> ${after.total_tokens} (${formatDelta(after.total_tokens, before.total_tokens)})`
          ],
          [
            'cached_tokens',
            `${before.cached_tokens} -> ${after.cached_tokens} (${formatDelta(after.cached_tokens, before.cached_tokens)})`
          ],
          [
            'tool_definition_tokens',
            `${before.tool_definition_tokens} -> ${after.tool_definition_tokens} (${formatDelta(after.tool_definition_tokens, before.tool_definition_tokens)})`
          ],
          [
            'mcp_output_tokens',
            `${before.mcp_output_tokens} -> ${after.mcp_output_tokens} (${formatDelta(after.mcp_output_tokens, before.mcp_output_tokens)})`
          ],
          [
            'subagent_count',
            `${before.subagent_count} -> ${after.subagent_count} (${formatDelta(after.subagent_count, before.subagent_count)})`
          ],
          [
            'savings_tokens',
            `${before.savings_tokens ?? 0} -> ${after.savings_tokens ?? 0} (${formatDelta(after.savings_tokens ?? 0, before.savings_tokens ?? 0)})`
          ]
        ])}\n`
      );
      if (after.recommendations.length > 0) {
        process.stdout.write('\nafter_recommendations:\n');
        for (const recommendation of after.recommendations.slice(0, 6)) {
          process.stdout.write(`- ${recommendation}\n`);
        }
      }
    });

  const queue = cmd
    .command('queue')
    .description('Manage persisted token optimization recommendations');

  queue
    .command('list')
    .description('List saved recommendations from local runs and imported sessions')
    .option('--status <status>', 'Filter by status: open|accepted|dismissed')
    .option('--json', 'Output as JSON')
    .action(async (options: { status?: 'open' | 'accepted' | 'dismissed'; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const items = await listRecommendationQueue(layout.projectRoot, {
        ...(options.status ? { status: options.status } : {})
      });

      if (options.json) {
        writeJson({ items });
        return;
      }

      if (items.length === 0) {
        process.stdout.write('No recommendations in queue.\n');
        return;
      }

      for (const item of items) {
        process.stdout.write(
          `${item.id}\t${item.status}\t${item.impact}\t${item.estimated_token_savings}\t${item.title}\n`
        );
      }
    });

  queue
    .command('accept')
    .description('Mark a recommendation as accepted')
    .requiredOption('--id <id>', 'Recommendation id')
    .option('--json', 'Output as JSON')
    .action(async (options: { id: string; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const item = await updateRecommendationStatus({
        projectRoot: layout.projectRoot,
        id: options.id.trim(),
        status: 'accepted'
      });
      if (!item) throw new Error(`Recommendation not found: ${options.id.trim()}`);
      if (options.json) {
        writeJson({ item });
        return;
      }
      process.stdout.write(`accepted: ${item.id}\n`);
    });

  queue
    .command('dismiss')
    .description('Dismiss a recommendation from the active queue')
    .requiredOption('--id <id>', 'Recommendation id')
    .option('--json', 'Output as JSON')
    .action(async (options: { id: string; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const item = await updateRecommendationStatus({
        projectRoot: layout.projectRoot,
        id: options.id.trim(),
        status: 'dismissed'
      });
      if (!item) throw new Error(`Recommendation not found: ${options.id.trim()}`);
      if (options.json) {
        writeJson({ item });
        return;
      }
      process.stdout.write(`dismissed: ${item.id}\n`);
    });

  return cmd;
}
