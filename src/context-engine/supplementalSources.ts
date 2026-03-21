import fs from 'node:fs/promises';
import path from 'node:path';
import type { ContextPackage, ContextPackageSupplementalSource } from './retrieval.js';
import { listLocalRuns, readRunTrace } from '../agent/runStore.js';
import { listAgentSessions } from '../telemetry/agentSession.js';

type ScoredSupplementalSource = ContextPackageSupplementalSource & { score: number };

const TOKEN_INTELLIGENCE_KEYWORDS = new Set([
  'agent',
  'budget',
  'cache',
  'caching',
  'cost',
  'hotspot',
  'hotspots',
  'mcp',
  'optimize',
  'optimization',
  'prompt',
  'subagent',
  'telemetry',
  'token',
  'tokens',
  'trace',
  'waste'
]);

const CODE_HOTSPOTS = [
  {
    path: 'src/agent/efficiency/index.ts',
    kind: 'code_file',
    title: 'Agent efficiency engine',
    summary:
      'Provider-aware token budgeting, waste-driver ranking, savings recommendations, and trace generation.',
    keywords: ['token', 'cost', 'waste', 'optimization', 'trace', 'cache', 'budget']
  },
  {
    path: 'src/agent/localAgent.ts',
    kind: 'code_file',
    title: 'Local agent execution loop',
    summary:
      'Review-first local run orchestration, prompt assembly, validation flow, and run artifact emission.',
    keywords: ['agent', 'local', 'run', 'trace', 'validation', 'prompt', 'patch']
  },
  {
    path: 'src/cad-sdk/contextProvider.ts',
    kind: 'code_file',
    title: 'SDK profiling and retrieval surface',
    summary:
      'Shared package-building and local-run profiling logic used by both the SDK and CLI.',
    keywords: ['sdk', 'profile', 'package', 'retrieval', 'trace', 'budget']
  },
  {
    path: 'src/cli/optimizeCommands.ts',
    kind: 'code_file',
    title: 'Optimize CLI workflows',
    summary:
      'Human and JSON reporting for run optimization, comparisons, and savings analysis.',
    keywords: ['optimize', 'report', 'compare', 'cli', 'savings']
  },
  {
    path: 'docs/TOKEN_INTELLIGENCE.md',
    kind: 'doc',
    title: 'Token intelligence product guidance',
    summary:
      'Operational guide for how ContextOS reduces spend through retrieval, execution, and optimization.',
    keywords: ['token', 'cost', 'cache', 'optimization', 'retrieval', 'guide']
  }
] as const;

function toPosixPath(p: string): string {
  return p.replaceAll('\\', '/');
}

function tokenize(text: string | undefined): string[] {
  if (!text) return [];
  return text
    .toLowerCase()
    .split(/[^a-z0-9_./-]+/)
    .map((token) => token.trim())
    .filter(Boolean);
}

function scoreByTaskKeywords(taskTokens: ReadonlySet<string>, keywords: readonly string[]): number {
  let score = 0;
  for (const keyword of keywords) {
    if (taskTokens.has(keyword)) score += 2;
  }
  return score;
}

function shouldAttachSupplementalSources(task: string | undefined): boolean {
  const tokens = tokenize(task);
  return tokens.some((token) => TOKEN_INTELLIGENCE_KEYWORDS.has(token));
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function collectCodeHotspots(
  projectRoot: string,
  taskTokens: ReadonlySet<string>
): Promise<ScoredSupplementalSource[]> {
  const sources: ScoredSupplementalSource[] = [];
  for (const hotspot of CODE_HOTSPOTS) {
    const fullPath = path.join(projectRoot, hotspot.path);
    if (!(await fileExists(fullPath))) continue;
    const score = 3 + scoreByTaskKeywords(taskTokens, hotspot.keywords);
    sources.push({
      id: `code:${hotspot.path}`,
      kind: hotspot.kind,
      title: hotspot.title,
      summary: hotspot.summary,
      path: hotspot.path,
      score
    });
  }
  return sources;
}

async function collectLocalRunSources(
  projectRoot: string,
  taskTokens: ReadonlySet<string>
): Promise<ScoredSupplementalSource[]> {
  const runs = await listLocalRuns(projectRoot);
  const sources: ScoredSupplementalSource[] = [];

  for (const run of runs.slice(0, 4)) {
    const trace = await readRunTrace(projectRoot, run.id);
    const runTaskTokens = new Set(tokenize(run.requirement));
    const sharedTaskKeywords = [...taskTokens].filter((token) => runTaskTokens.has(token)).length;
    const totalTokens =
      trace?.prompt.token_usage.actual_total_tokens ??
      trace?.prompt.token_usage.estimated_total_tokens ??
      run.token_usage?.actual_total_tokens ??
      run.token_usage?.estimated_total_tokens ??
      0;
    const wasteDriver = trace?.optimization.waste_drivers[0]?.label ?? 'No dominant waste driver';
    const savingsTokens = trace?.optimization.savings_opportunity.tokens ?? 0;
    const baseScore = 4 + sharedTaskKeywords;

    sources.push({
      id: `run:${run.id}:trace`,
      kind: 'run_trace',
      title: `Local run ${run.id.slice(0, 8)} trace`,
      summary: `${run.status} run for "${run.requirement}" consumed ${totalTokens} tokens; top waste driver: ${wasteDriver}.`,
      path: `.cad/runs/${run.id}/trace.json`,
      tokens_hint: totalTokens,
      score: baseScore + (totalTokens > 0 ? 2 : 0)
    });

    if (trace) {
      sources.push({
        id: `run:${run.id}:optimization`,
        kind: 'optimization_report',
        title: `Optimization report ${run.id.slice(0, 8)}`,
        summary: `Recommended profile ${trace.optimization.recommended_profile}; estimated savings ${savingsTokens} tokens.`,
        path: `.cad/runs/${run.id}/optimization.json`,
        tokens_hint: savingsTokens,
        score: baseScore + (savingsTokens > 0 ? 3 : 1)
      });
    }

    if ((run.changes?.files ?? 0) > 0) {
      sources.push({
        id: `run:${run.id}:patch`,
        kind: 'patch_diff',
        title: `Patch diff ${run.id.slice(0, 8)}`,
        summary: `Patch artifact touches ${run.changes?.files ?? 0} files and captures the exact edit set for replay or review.`,
        path: `.cad/runs/${run.id}/patch.diff`,
        score: baseScore + 1
      });
    }

    if (run.validation?.ok === false) {
      sources.push({
        id: `run:${run.id}:validation`,
        kind: 'validation_failure',
        title: `Validation failure ${run.id.slice(0, 8)}`,
        summary: `Validation failed for ${run.validation.commands.length} command(s); use this to study repair-loop overhead.`,
        path: `.cad/runs/${run.id}/evidence.json`,
        score: baseScore + 2
      });
    }
  }

  return sources;
}

async function collectImportedSessionSources(
  projectRoot: string,
  taskTokens: ReadonlySet<string>
): Promise<ScoredSupplementalSource[]> {
  const sessions = await listAgentSessions(projectRoot);
  const sources: ScoredSupplementalSource[] = [];

  for (const session of sessions.filter((item) => item.source_type !== 'contextos').slice(0, 4)) {
    const sessionTaskTokens = new Set(tokenize(session.requirement ?? session.title));
    const sharedTaskKeywords = [...taskTokens].filter((token) => sessionTaskTokens.has(token)).length;
    const providerLabel = [session.provider, session.model].filter(Boolean).join(':');
    sources.push({
      id: `session:${session.id}`,
      kind: 'imported_session',
      title: session.title,
      summary:
        `${session.source_type.replaceAll('_', ' ')} session` +
        `${providerLabel ? ` on ${providerLabel}` : ''} used ${session.token_usage.total_tokens} tokens` +
        `${session.top_waste_driver ? `; top waste driver: ${session.top_waste_driver}` : ''}.`,
      path: `.cad/telemetry/sessions/${session.id}.json`,
      tokens_hint: session.token_usage.total_tokens,
      score: 5 + sharedTaskKeywords + (session.token_usage.cached_tokens > 0 ? 1 : 0)
    });
  }

  return sources;
}

export async function enrichContextPackageWithSupplementalSources(options: {
  projectRoot: string;
  pkg: ContextPackage;
}): Promise<ContextPackage> {
  if (!shouldAttachSupplementalSources(options.pkg.task)) {
    return options.pkg;
  }

  const taskTokens = new Set(tokenize(options.pkg.task));
  const [codeHotspots, localRuns, importedSessions] = await Promise.all([
    collectCodeHotspots(options.projectRoot, taskTokens),
    collectLocalRunSources(options.projectRoot, taskTokens),
    collectImportedSessionSources(options.projectRoot, taskTokens)
  ]);

  const selected = [...localRuns, ...importedSessions, ...codeHotspots]
    .sort((left, right) => right.score - left.score || left.title.localeCompare(right.title))
    .slice(0, 10)
    .map(({ score, ...source }) => ({
      ...source,
      score
    }));

  if (selected.length === 0) return options.pkg;
  return {
    ...options.pkg,
    supplemental_sources: selected
  };
}
