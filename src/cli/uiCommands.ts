import { Command } from 'commander';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { listLocalRuns, readRunTrace, runDir } from '../agent/runStore.js';
import { localStackStatus } from '../local/localStack.js';
import { resolveProjectLayout } from '../runtime/projectLayout.js';
import { listAgentSessions } from '../telemetry/agentSession.js';
import { color, formatPercent, renderBar, severityTone, toneByBudgetStatus, truncate } from './tty.js';

async function loadDashboardData(projectRoot: string, runId?: string): Promise<{
  run:
    | {
        id: string;
        trace: Awaited<ReturnType<typeof readRunTrace>>;
        patchPreview: string[];
      }
    | undefined;
  runs: Awaited<ReturnType<typeof listLocalRuns>>;
  sessions: Awaited<ReturnType<typeof listAgentSessions>>;
  local: Awaited<ReturnType<typeof localStackStatus>>;
}> {
  const [runs, sessions, local] = await Promise.all([
    listLocalRuns(projectRoot),
    listAgentSessions(projectRoot),
    localStackStatus({ projectRoot })
  ]);
  const selectedRun = runId ? runs.find((run) => run.id === runId) ?? runs[0] : runs[0];
  if (!selectedRun) return { run: undefined, runs, sessions, local };

  const trace = await readRunTrace(projectRoot, selectedRun.id);
  const patchPath = path.join(runDir(projectRoot, selectedRun.id), 'patch.diff');
  let patchPreview: string[] = [];
  try {
    patchPreview = (await fs.readFile(patchPath, 'utf8'))
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 0)
      .slice(0, 12);
  } catch {
    patchPreview = [];
  }

  return {
    run: {
      id: selectedRun.id,
      trace,
      patchPreview
    },
    runs,
    sessions,
    local
  };
}

function clearScreen(): void {
  if (!process.stdout.isTTY) return;
  process.stdout.write('\u001B[2J\u001B[0f');
}

function renderDashboard(data: Awaited<ReturnType<typeof loadDashboardData>>, projectRoot: string): string {
  const lines: string[] = [];
  lines.push(color('ContextOS UI', 'bold'));
  lines.push(`${projectRoot}`);
  lines.push('');

  lines.push(color('Local Stack', 'cyan'));
  if (data.local.processes.length === 0) {
    lines.push('  no local processes recorded');
  } else {
    for (const proc of data.local.processes) {
      lines.push(
        `  ${proc.alive ? color('RUNNING', 'green') : color('STOPPED', 'red')} ${proc.name} pid=${proc.pid}`
      );
    }
  }
  lines.push(`  web: ${data.local.web_url ?? '(unset)'}`);
  lines.push('');

  if (data.run?.trace) {
    const trace = data.run.trace;
    const totalTokens =
      trace.prompt.token_usage.actual_total_tokens ?? trace.prompt.token_usage.estimated_total_tokens;
    const budgetTokens = Math.max(1, trace.retrieval.tokens_budget);
    lines.push(color('Budget Gauge', 'cyan'));
    lines.push(
      `  ${renderBar({ value: totalTokens, total: budgetTokens, width: 28 })} ${totalTokens}/${budgetTokens} tokens ${color(trace.cost.budget_status, toneByBudgetStatus(trace.cost.budget_status))}`
    );
    lines.push('');

    lines.push(color('Run Trace', 'cyan'));
    lines.push(`  run: ${trace.run_id ?? data.run.id}`);
    lines.push(`  model: ${(trace.llm.provider ?? 'auto')}:${trace.llm.model}`);
    lines.push(`  prompt fingerprint: ${trace.prompt.prompt_fingerprint.slice(0, 16)}`);
    lines.push(
      `  cached/tool/mcp/subagents: ${trace.prompt.cached_tokens}/${trace.prompt.tool_definition_tokens}/${trace.prompt.mcp_output_tokens}/${trace.execution?.subagent_count ?? 0}`
    );
    lines.push('');

    lines.push(color('Retrieval Package', 'cyan'));
    lines.push(`  selected: ${trace.retrieval.selected_ids.join(', ') || '(none)'}`);
    if ((trace.retrieval.supplemental_source_ids?.length ?? 0) > 0) {
      lines.push(
        `  supplemental: ${trace.retrieval.supplemental_source_ids?.slice(0, 5).join(', ')}`
      );
    }
    lines.push('');

    lines.push(color('Waste Drivers', 'cyan'));
    for (const driver of trace.optimization.waste_drivers.slice(0, 5)) {
      lines.push(
        `  ${driver.label.padEnd(24)} ${String(driver.tokens).padStart(6)} ${formatPercent(driver.share)}`
      );
    }
    lines.push('');

    lines.push(color('Recommendations', 'cyan'));
    for (const recommendation of trace.optimization.recommendations.slice(0, 5)) {
      lines.push(
        `  [${color(recommendation.impact.toUpperCase(), severityTone(recommendation.impact === 'high' ? 'high' : recommendation.impact === 'medium' ? 'medium' : 'low'))}] ${truncate(recommendation.title, 68)}`
      );
    }
    if (trace.optimization.provider_cache_hint) {
      lines.push(`  cache hint: ${trace.optimization.provider_cache_hint.summary}`);
    }
    lines.push('');

    lines.push(color('Artifact Preview', 'cyan'));
    if (data.run.patchPreview.length === 0) {
      lines.push('  no patch preview available');
    } else {
      for (const line of data.run.patchPreview) lines.push(`  ${truncate(line, 92)}`);
    }
    lines.push('');
  } else {
    lines.push(color('Run Trace', 'cyan'));
    lines.push('  no local runs found yet');
    lines.push('');
  }

  lines.push(color('Imported Sessions', 'cyan'));
  if (data.sessions.length === 0) {
    lines.push('  no session telemetry imported yet');
  } else {
    for (const session of data.sessions.slice(0, 6)) {
      lines.push(
        `  ${session.id.padEnd(20)} ${session.source_type.padEnd(18)} ${String(session.token_usage.total_tokens).padStart(6)} ${truncate(session.title, 42)}`
      );
    }
  }
  lines.push('');

  lines.push(color('Recent Runs', 'cyan'));
  if (data.runs.length === 0) {
    lines.push('  no runs recorded');
  } else {
    for (const run of data.runs.slice(0, 6)) {
      lines.push(
        `  ${run.id.slice(0, 8)} ${run.status.padEnd(10)} ${truncate(run.requirement, 68)}`
      );
    }
  }

  return `${lines.join('\n')}\n`;
}

export function createUiCommands(): Command {
  return new Command('ui')
    .description('Launch a terminal dashboard for budgets, traces, sessions, and local stack health')
    .option('--id <runId>', 'Focus on a specific local run id')
    .option('--watch', 'Refresh until interrupted')
    .option('--refresh <seconds>', 'Refresh interval when --watch is enabled', (value) => Number(value), 2)
    .action(async (options: { id?: string; watch?: boolean; refresh: number }) => {
      const layout = await resolveProjectLayout();

      const renderOnce = async (): Promise<void> => {
        const data = await loadDashboardData(layout.projectRoot, options.id);
        clearScreen();
        process.stdout.write(renderDashboard(data, layout.projectRoot));
      };

      await renderOnce();
      if (!options.watch) return;

      const intervalMs = Math.max(1, options.refresh) * 1000;
      await new Promise<void>((resolve) => {
        const timer = setInterval(() => {
          void renderOnce();
        }, intervalMs);
        const stop = () => {
          clearInterval(timer);
          resolve();
        };
        process.on('SIGINT', stop);
        process.on('SIGTERM', stop);
      });
    });
}
