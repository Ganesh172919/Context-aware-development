import { Command } from 'commander';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import readline from 'node:readline';
import { listLocalRuns, readRunTrace, runDir } from '../agent/runStore.js';
import { localStackStatus } from '../local/localStack.js';
import { listCostProfiles, readCostPolicy } from '../runtime/costPolicy.js';
import { resolveProjectLayout } from '../runtime/projectLayout.js';
import {
  listRecommendationQueue,
  updateRecommendationStatus
} from '../runtime/recommendationQueue.js';
import { listAgentSessions } from '../telemetry/agentSession.js';
import {
  color,
  formatPercent,
  renderBar,
  severityTone,
  supportsColor,
  toneByBudgetStatus,
  truncate
} from './tty.js';

type PaneId =
  | 'overview'
  | 'retrieval'
  | 'waste'
  | 'queue'
  | 'sessions'
  | 'artifacts'
  | 'history'
  | 'stack';

const PANES: Array<{ id: PaneId; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'retrieval', label: 'Retrieval' },
  { id: 'waste', label: 'Waste' },
  { id: 'queue', label: 'Queue' },
  { id: 'sessions', label: 'Sessions' },
  { id: 'artifacts', label: 'Artifacts' },
  { id: 'history', label: 'History' },
  { id: 'stack', label: 'Stack' }
];

async function loadDashboardData(
  projectRoot: string,
  runId?: string
): Promise<{
  run:
    | {
        id: string;
        summary: Awaited<ReturnType<typeof listLocalRuns>>[number];
        trace: Awaited<ReturnType<typeof readRunTrace>>;
        patchPreview: string[];
      }
    | undefined;
  runs: Awaited<ReturnType<typeof listLocalRuns>>;
  sessions: Awaited<ReturnType<typeof listAgentSessions>>;
  queue: Awaited<ReturnType<typeof listRecommendationQueue>>;
  local: Awaited<ReturnType<typeof localStackStatus>>;
  costProfiles: Awaited<ReturnType<typeof listCostProfiles>>;
  defaultCostProfile: string;
}> {
  const [runs, sessions, queue, local, costProfiles, costPolicy] = await Promise.all([
    listLocalRuns(projectRoot),
    listAgentSessions(projectRoot),
    listRecommendationQueue(projectRoot),
    localStackStatus({ projectRoot }),
    listCostProfiles(projectRoot),
    readCostPolicy(projectRoot)
  ]);
  const selectedRun = runId ? (runs.find((run) => run.id === runId) ?? runs[0]) : runs[0];
  if (!selectedRun) {
    return {
      run: undefined,
      runs,
      sessions,
      queue,
      local,
      costProfiles,
      defaultCostProfile: costPolicy.default_profile
    };
  }

  const trace = await readRunTrace(projectRoot, selectedRun.id);
  const patchPath = path.join(runDir(projectRoot, selectedRun.id), 'patch.diff');
  let patchPreview: string[] = [];
  try {
    patchPreview = (await fs.readFile(patchPath, 'utf8'))
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 0)
      .slice(0, 18);
  } catch {
    patchPreview = [];
  }

  return {
    run: {
      id: selectedRun.id,
      summary: selectedRun,
      trace,
      patchPreview
    },
    runs,
    sessions,
    queue,
    local,
    costProfiles,
    defaultCostProfile: costPolicy.default_profile
  };
}

function clearScreen(): void {
  if (!process.stdout.isTTY) return;
  process.stdout.write('\u001B[2J\u001B[0f');
}

function budgetLine(data: Awaited<ReturnType<typeof loadDashboardData>>): string[] {
  if (!data.run?.trace) return ['No local run selected yet.'];
  const trace = data.run.trace;
  const totalTokens =
    trace.prompt.token_usage.actual_total_tokens ?? trace.prompt.token_usage.estimated_total_tokens;
  const budgetTokens = Math.max(1, trace.retrieval.tokens_budget);
  return [
    `Budget ${renderBar({ value: totalTokens, total: budgetTokens, width: 28 })} ${totalTokens}/${budgetTokens} ${color(trace.cost.budget_status, toneByBudgetStatus(trace.cost.budget_status))}`,
    `Model ${trace.llm.provider ?? 'auto'}:${trace.llm.model} | fingerprint ${trace.prompt.prompt_fingerprint.slice(0, 16)}`,
    `Cached/tool/MCP/subagents ${trace.prompt.cached_tokens}/${trace.prompt.tool_definition_tokens}/${trace.prompt.mcp_output_tokens}/${trace.execution?.subagent_count ?? 0}`
  ];
}

function renderOverview(data: Awaited<ReturnType<typeof loadDashboardData>>): string[] {
  const lines: string[] = [];
  lines.push(color('Budget', 'cyan'));
  lines.push(...budgetLine(data));
  if (data.run?.summary.execution?.validation_profile) {
    lines.push(
      `Run ${data.run.summary.status} | validation ${data.run.summary.execution.validation_profile} | timeout ${data.run.summary.execution.timeout_seconds ?? 'n/a'}s`
    );
  }
  const staleRuns = data.runs.filter((run) => run.status === 'stale');
  if (staleRuns.length > 0) {
    lines.push(color(`Alert: ${staleRuns.length} stale run(s) need review or retry`, 'yellow'));
  }
  lines.push('');
  lines.push(color('Local Stack', 'cyan'));
  lines.push(
    `Mode ${data.local.mode} | backend ${data.local.backend} | web ${data.local.web_url ?? '(unset)'}`
  );
  if (data.local.processes.length === 0) {
    lines.push('No local processes recorded.');
  } else {
    for (const proc of data.local.processes) {
      lines.push(
        `${proc.alive ? color('RUNNING', 'green') : color('STOPPED', 'red')} ${proc.name} pid=${proc.pid}`
      );
    }
  }
  lines.push('');
  lines.push(color('Recommendation Queue', 'cyan'));
  const open = data.queue.filter((item) => item.status === 'open');
  lines.push(
    `Open ${open.length} | recoverable ${open.reduce((sum, item) => sum + item.estimated_token_savings, 0)} tokens`
  );
  for (const item of open.slice(0, 5)) {
    lines.push(
      `[${color(item.impact.toUpperCase(), severityTone(item.impact))}] ${truncate(item.title, 88)}`
    );
  }
  if (open.length === 0) lines.push('No open recommendations.');
  else lines.push('Next: `cad optimize queue accept --id <id>` or open Queue pane for triage.');
  lines.push('');
  lines.push(color('Default Cost Profile', 'cyan'));
  const defaultProfile =
    data.costProfiles.find((profile) => profile.name === data.defaultCostProfile) ??
    data.costProfiles[0];
  if (defaultProfile) {
    lines.push(
      `${defaultProfile.name} | ${defaultProfile.profile.model_preference} | tokens ${defaultProfile.profile.budget_tokens ?? 'n/a'} | usd ${defaultProfile.profile.budget_usd ?? 'n/a'} | hard_stop ${String(defaultProfile.profile.hard_stop)}`
    );
    lines.push(defaultProfile.profile.description);
  }
  return lines;
}

function renderRetrieval(data: Awaited<ReturnType<typeof loadDashboardData>>): string[] {
  const lines: string[] = [color('Retrieval Package', 'cyan')];
  if (!data.run?.trace) {
    lines.push('No local run selected yet.');
    return lines;
  }
  const trace = data.run.trace;
  lines.push(`Strategy ${trace.retrieval.strategy}`);
  lines.push(
    `Selected ${trace.retrieval.selected_units} | skipped ${trace.retrieval.skipped_units} | truncated ${String(trace.retrieval.truncated)}`
  );
  lines.push(`Chars ${trace.retrieval.chars_used}/${trace.retrieval.chars_budget}`);
  lines.push(`Tokens ${trace.retrieval.tokens_used}/${trace.retrieval.tokens_budget}`);
  lines.push(`Units ${trace.retrieval.selected_ids.join(', ') || '(none)'}`);
  if ((trace.retrieval.supplemental_source_ids?.length ?? 0) > 0) {
    lines.push(`Supplemental ${trace.retrieval.supplemental_source_ids?.slice(0, 8).join(', ')}`);
  }
  const exclusionEntries = Object.entries(trace.retrieval.exclusion_reasons ?? {});
  if (exclusionEntries.length > 0) {
    lines.push('');
    lines.push('Exclusions');
    for (const [reason, count] of exclusionEntries.slice(0, 8)) {
      lines.push(`- ${reason}: ${count}`);
    }
  }
  return lines;
}

function renderWaste(data: Awaited<ReturnType<typeof loadDashboardData>>): string[] {
  const lines: string[] = [color('Waste Drivers', 'cyan')];
  if (!data.run?.trace) {
    lines.push('No local run selected yet.');
    return lines;
  }
  for (const driver of data.run.trace.optimization.waste_drivers.slice(0, 8)) {
    lines.push(
      `${driver.label.padEnd(24)} ${String(driver.tokens).padStart(6)} ${formatPercent(driver.share)}`
    );
  }
  if (data.run.trace.optimization.provider_cache_hint) {
    lines.push('');
    lines.push(color('Cache Hint', 'cyan'));
    lines.push(data.run.trace.optimization.provider_cache_hint.summary);
  }
  return lines;
}

function renderQueue(
  data: Awaited<ReturnType<typeof loadDashboardData>>,
  options?: { interactive?: boolean; selectedIndex?: number }
): string[] {
  const lines: string[] = [color('Recommendation Queue', 'cyan')];
  if (data.queue.length === 0) {
    lines.push('No recommendations in queue.');
    return lines;
  }
  const items = data.queue.slice(0, 10);
  for (const [index, item] of items.entries()) {
    const prefix =
      options?.interactive && options.selectedIndex === index ? color('>', 'green') : ' ';
    lines.push(
      `${prefix} ${item.id.slice(0, 10)} ${item.status.padEnd(9)} ${item.source_kind}:${truncate(item.source_id, 16)} ${String(item.estimated_token_savings).padStart(5)} ${truncate(item.title, 52)}`
    );
  }
  lines.push('');
  lines.push('Use `cad optimize queue accept --id <id>` or `dismiss` to triage queue items.');
  if (options?.interactive) {
    lines.push('Interactive: j/k move | a accept | d dismiss');
  }
  return lines;
}

function renderSessions(data: Awaited<ReturnType<typeof loadDashboardData>>): string[] {
  const lines: string[] = [color('Imported Sessions', 'cyan')];
  const imported = data.sessions.filter((session) => session.source_type !== 'contextos');
  if (imported.length === 0) {
    lines.push('No imported session telemetry yet.');
    return lines;
  }
  for (const session of imported.slice(0, 10)) {
    lines.push(
      `${session.source_type.padEnd(18)} ${String(session.token_usage.total_tokens).padStart(6)} ${(session.provider ?? session.source_type).padEnd(12)} ${truncate(session.title, 48)}`
    );
  }
  return lines;
}

function renderArtifacts(data: Awaited<ReturnType<typeof loadDashboardData>>): string[] {
  const lines: string[] = [color('Artifact Preview', 'cyan')];
  if (!data.run) {
    lines.push('No local run selected yet.');
    return lines;
  }
  lines.push(`Run ${data.run.id}`);
  if (data.run.patchPreview.length === 0) {
    lines.push('No patch preview available.');
    return lines;
  }
  for (const line of data.run.patchPreview) {
    lines.push(truncate(line, 100));
  }
  return lines;
}

function renderHistory(data: Awaited<ReturnType<typeof loadDashboardData>>): string[] {
  const lines: string[] = [color('History', 'cyan')];
  if (data.runs.length === 0) {
    lines.push('No runs recorded.');
  } else {
    lines.push('Recent runs');
    for (const run of data.runs.slice(0, 8)) {
      lines.push(
        `${run.id.slice(0, 8)} ${run.status.padEnd(10)} ${(run.execution?.validation_profile ?? 'n/a').padEnd(8)} ${truncate(run.requirement, 60)}`
      );
    }
    if (data.runs.length >= 2) {
      const latest = data.runs[0]!;
      const previous = data.runs[1]!;
      const latestTokens =
        latest.token_usage?.actual_total_tokens ?? latest.token_usage?.estimated_total_tokens ?? 0;
      const previousTokens =
        previous.token_usage?.actual_total_tokens ??
        previous.token_usage?.estimated_total_tokens ??
        0;
      lines.push('');
      lines.push(
        `Latest delta vs prior: ${latest.id.slice(0, 8)} ${latestTokens - previousTokens >= 0 ? '+' : ''}${latestTokens - previousTokens} tokens`
      );
    }
  }
  lines.push('');
  lines.push('Cost profiles');
  for (const profile of data.costProfiles.slice(0, 6)) {
    lines.push(
      `${profile.is_default ? '*' : '-'} ${profile.name.padEnd(9)} ${profile.profile.model_preference.padEnd(8)} tokens=${String(profile.profile.budget_tokens ?? 'n/a').padEnd(5)} hard_stop=${String(profile.profile.hard_stop)}`
    );
  }
  return lines;
}

function renderStack(data: Awaited<ReturnType<typeof loadDashboardData>>): string[] {
  const lines: string[] = [color('Local Stack', 'cyan')];
  lines.push(`Mode ${data.local.mode} | backend ${data.local.backend}`);
  lines.push(`Web ${data.local.web_url ?? '(unset)'}`);
  if (data.local.processes.length === 0) {
    lines.push('No local processes recorded.');
  } else {
    for (const proc of data.local.processes) {
      lines.push(
        `${proc.alive ? color('RUNNING', 'green') : color('STOPPED', 'red')} ${proc.name} pid=${proc.pid} log=${proc.log_path}`
      );
    }
  }
  lines.push('');
  lines.push(color('Onboarding', 'cyan'));
  lines.push('1. `cad doctor`');
  lines.push('2. `cad local up --lite --demo` or `cad local up --full --demo`');
  lines.push('3. `cad agent local profile --cost-profile balanced --requirement "..."`');
  lines.push('4. `cad agent local run --cost-profile balanced --requirement "..."`');
  lines.push('5. `cad optimize queue list`');
  return lines;
}

function renderPane(
  pane: PaneId,
  data: Awaited<ReturnType<typeof loadDashboardData>>,
  options?: { interactive?: boolean; selectedQueueIndex?: number }
): string[] {
  switch (pane) {
    case 'overview':
      return renderOverview(data);
    case 'retrieval':
      return renderRetrieval(data);
    case 'waste':
      return renderWaste(data);
    case 'queue':
      return renderQueue(data, {
        ...(options?.interactive !== undefined ? { interactive: options.interactive } : {}),
        ...(options?.selectedQueueIndex !== undefined
          ? { selectedIndex: options.selectedQueueIndex }
          : {})
      });
    case 'sessions':
      return renderSessions(data);
    case 'artifacts':
      return renderArtifacts(data);
    case 'history':
      return renderHistory(data);
    case 'stack':
      return renderStack(data);
  }
}

function renderTabs(activePane: PaneId): string {
  return PANES.map((pane, index) => {
    const label = `${index + 1}:${pane.label}`;
    if (pane.id === activePane) return color(`[${label}]`, 'green');
    return supportsColor() ? color(label, 'dim') : label;
  }).join('  ');
}

function renderDashboard(options: {
  data: Awaited<ReturnType<typeof loadDashboardData>>;
  projectRoot: string;
  pane: PaneId;
  interactive: boolean;
  selectedQueueIndex?: number;
}): string {
  const lines: string[] = [];
  lines.push(color('ContextOS UI', 'bold'));
  lines.push(options.projectRoot);
  lines.push(renderTabs(options.pane));
  if (options.interactive) {
    lines.push('Keys: 1-8 switch panes | Left/Right navigate | r refresh | q quit');
  }
  lines.push('');
  lines.push(
    ...renderPane(options.pane, options.data, {
      interactive: options.interactive,
      ...(options.selectedQueueIndex !== undefined
        ? { selectedQueueIndex: options.selectedQueueIndex }
        : {})
    })
  );
  return `${lines.join('\n')}\n`;
}

async function runInteractiveUi(options: {
  projectRoot: string;
  runId?: string;
  initialPane: PaneId;
  refreshSeconds: number;
  watch: boolean;
}): Promise<void> {
  let activePane = options.initialPane;
  let selectedQueueIndex = 0;

  const render = async (): Promise<void> => {
    const data = await loadDashboardData(options.projectRoot, options.runId);
    const maxQueueIndex = Math.max(0, Math.min(data.queue.length - 1, selectedQueueIndex));
    selectedQueueIndex = maxQueueIndex;
    clearScreen();
    process.stdout.write(
      renderDashboard({
        data,
        projectRoot: options.projectRoot,
        pane: activePane,
        interactive: true,
        selectedQueueIndex
      })
    );
  };

  await render();

  const intervalMs = Math.max(1, options.refreshSeconds) * 1000;
  await new Promise<void>((resolve) => {
    const stop = () => {
      process.stdin.off('keypress', onKeypress);
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
      if (timer) clearInterval(timer);
      if (process.stdin.isTTY) process.stdin.setRawMode(false);
      resolve();
    };

    const onKeypress = (_value: string, key: readline.Key) => {
      if (key.ctrl && key.name === 'c') {
        stop();
        return;
      }
      if (key.name === 'q' || key.name === 'escape') {
        stop();
        return;
      }
      if (key.name === 'r') {
        void render();
        return;
      }
      if (activePane === 'queue' && key.name === 'j') {
        selectedQueueIndex += 1;
        void render();
        return;
      }
      if (activePane === 'queue' && key.name === 'k') {
        selectedQueueIndex = Math.max(0, selectedQueueIndex - 1);
        void render();
        return;
      }
      if (activePane === 'queue' && (key.name === 'a' || key.name === 'd')) {
        void (async () => {
          const data = await loadDashboardData(options.projectRoot, options.runId);
          const item = data.queue[selectedQueueIndex];
          if (!item) return;
          await updateRecommendationStatus({
            projectRoot: options.projectRoot,
            id: item.id,
            status: key.name === 'a' ? 'accepted' : 'dismissed'
          });
          selectedQueueIndex = Math.max(0, Math.min(selectedQueueIndex, data.queue.length - 2));
          await render();
        })();
        return;
      }
      if (key.name === 'right') {
        const current = PANES.findIndex((pane) => pane.id === activePane);
        activePane = PANES[(current + 1) % PANES.length]!.id;
        void render();
        return;
      }
      if (key.name === 'left') {
        const current = PANES.findIndex((pane) => pane.id === activePane);
        activePane = PANES[(current - 1 + PANES.length) % PANES.length]!.id;
        void render();
        return;
      }
      const digit = Number(key.sequence);
      if (Number.isInteger(digit) && digit >= 1 && digit <= PANES.length) {
        activePane = PANES[digit - 1]!.id;
        void render();
      }
    };

    readline.emitKeypressEvents(process.stdin);
    if (process.stdin.isTTY) process.stdin.setRawMode(true);
    process.stdin.on('keypress', onKeypress);
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);

    const timer = options.watch
      ? setInterval(() => {
          void render();
        }, intervalMs)
      : null;
  });
}

export function createUiCommands(): Command {
  return new Command('ui')
    .description(
      'Launch a terminal dashboard for budgets, retrieval, queue triage, and local stack health'
    )
    .option('--id <runId>', 'Focus on a specific local run id')
    .option('--pane <name>', `Initial pane: ${PANES.map((pane) => pane.id).join('|')}`)
    .option('--interactive', 'Force interactive terminal mode')
    .option('--once', 'Render once and exit')
    .option('--watch', 'Refresh until interrupted')
    .option(
      '--refresh <seconds>',
      'Refresh interval when --watch is enabled',
      (value) => Number(value),
      2
    )
    .action(
      async (options: {
        id?: string;
        pane?: string;
        interactive?: boolean;
        once?: boolean;
        watch?: boolean;
        refresh: number;
      }) => {
        const layout = await resolveProjectLayout();
        const initialPane = PANES.find((pane) => pane.id === options.pane)?.id ?? PANES[0]!.id;
        const interactive =
          options.once === true
            ? false
            : (options.interactive ?? false) ||
              (Boolean(process.stdout.isTTY) && Boolean(process.stdin.isTTY) && !options.watch);

        if (interactive) {
          await runInteractiveUi({
            projectRoot: layout.projectRoot,
            ...(options.id ? { runId: options.id } : {}),
            initialPane,
            refreshSeconds: options.refresh,
            watch: options.watch ?? false
          });
          return;
        }

        const renderOnce = async (): Promise<void> => {
          const data = await loadDashboardData(layout.projectRoot, options.id);
          clearScreen();
          process.stdout.write(
            renderDashboard({
              data,
              projectRoot: layout.projectRoot,
              pane: initialPane,
              interactive: false
            })
          );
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
      }
    );
}
