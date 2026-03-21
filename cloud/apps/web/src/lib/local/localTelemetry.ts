import fs from 'node:fs/promises';
import path from 'node:path';

type LocalRunSummary = {
  id: string;
  requirement: string;
  status: string;
  created_at: string;
  updated_at?: string;
};

type LocalRunTrace = {
  llm?: { provider?: string; model?: string };
  prompt?: {
    token_usage?: {
      estimated_total_tokens?: number;
      actual_total_tokens?: number;
    };
    cached_tokens?: number;
  };
  optimization?: {
    savings_opportunity?: { tokens?: number };
  };
};

type ImportedSession = {
  id: string;
  title: string;
  source_type: string;
  provider?: string;
  model?: string;
  created_at: string;
  token_usage?: {
    total_tokens?: number;
    cached_tokens?: number;
  };
};

export type LocalControlPlaneData = {
  project_root?: string;
  totals: {
    recent_runs: number;
    imported_sessions: number;
    total_tokens: number;
    cached_tokens: number;
    savings_tokens: number;
  };
  provider_mix: Array<{ provider: string; count: number }>;
  recent_runs: Array<{
    id: string;
    requirement: string;
    status: string;
    provider: string;
    model: string;
    total_tokens: number;
    savings_tokens: number;
    created_at: string;
  }>;
  imported_sessions: Array<{
    id: string;
    title: string;
    source_type: string;
    provider: string;
    model: string;
    total_tokens: number;
    cached_tokens: number;
    created_at: string;
  }>;
};

function toNumber(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

async function readJson<T>(filePath: string): Promise<T | null> {
  try {
    return JSON.parse(await fs.readFile(filePath, 'utf8')) as T;
  } catch {
    return null;
  }
}

async function listJsonFiles(dir: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
      .map((entry) => path.join(dir, entry.name))
      .sort();
  } catch {
    return [];
  }
}

export async function readLocalControlPlaneData(): Promise<LocalControlPlaneData | null> {
  const projectRoot = process.env.CONTEXTOS_PROJECT_ROOT?.trim();
  if (!projectRoot) return null;

  const runsRoot = path.join(projectRoot, '.cad', 'runs');
  const sessionsRoot = path.join(projectRoot, '.cad', 'telemetry', 'sessions');

  const runDirs = await fs
    .readdir(runsRoot, { withFileTypes: true })
    .then((entries) =>
      entries
        .filter((entry) => entry.isDirectory())
        .map((entry) => path.join(runsRoot, entry.name))
        .sort()
    )
    .catch(() => [] as string[]);

  const recentRuns: LocalControlPlaneData['recent_runs'] = [];
  const providerMix = new Map<string, number>();
  let totalTokens = 0;
  let cachedTokens = 0;
  let savingsTokens = 0;

  for (const runPath of runDirs.slice(-8).reverse()) {
    const summary = await readJson<LocalRunSummary>(path.join(runPath, 'run.json'));
    const trace = await readJson<LocalRunTrace>(path.join(runPath, 'trace.json'));
    if (!summary) continue;
    const provider = trace?.llm?.provider ?? 'contextos';
    const model = trace?.llm?.model ?? 'unknown';
    const runTokens =
      toNumber(trace?.prompt?.token_usage?.actual_total_tokens) ||
      toNumber(trace?.prompt?.token_usage?.estimated_total_tokens);
    const runCachedTokens = toNumber(trace?.prompt?.cached_tokens);
    const runSavings = toNumber(trace?.optimization?.savings_opportunity?.tokens);
    recentRuns.push({
      id: summary.id,
      requirement: summary.requirement,
      status: summary.status,
      provider,
      model,
      total_tokens: runTokens,
      savings_tokens: runSavings,
      created_at: summary.created_at
    });
    providerMix.set(provider, (providerMix.get(provider) ?? 0) + 1);
    totalTokens += runTokens;
    cachedTokens += runCachedTokens;
    savingsTokens += runSavings;
  }

  const importedSessions: LocalControlPlaneData['imported_sessions'] = [];
  for (const sessionPath of (await listJsonFiles(sessionsRoot)).reverse()) {
    const session = await readJson<ImportedSession>(sessionPath);
    if (!session || session.source_type === 'contextos') continue;
    importedSessions.push({
      id: session.id,
      title: session.title,
      source_type: session.source_type,
      provider: session.provider ?? session.source_type,
      model: session.model ?? 'unknown',
      total_tokens: toNumber(session.token_usage?.total_tokens),
      cached_tokens: toNumber(session.token_usage?.cached_tokens),
      created_at: session.created_at
    });
    providerMix.set(
      session.provider ?? session.source_type,
      (providerMix.get(session.provider ?? session.source_type) ?? 0) + 1
    );
    totalTokens += toNumber(session.token_usage?.total_tokens);
    cachedTokens += toNumber(session.token_usage?.cached_tokens);
  }

  return {
    project_root: projectRoot,
    totals: {
      recent_runs: recentRuns.length,
      imported_sessions: importedSessions.length,
      total_tokens: totalTokens,
      cached_tokens: cachedTokens,
      savings_tokens: savingsTokens
    },
    provider_mix: [...providerMix.entries()]
      .map(([provider, count]) => ({ provider, count }))
      .sort((left, right) => right.count - left.count || left.provider.localeCompare(right.provider)),
    recent_runs: recentRuns,
    imported_sessions: importedSessions.slice(0, 8)
  };
}
