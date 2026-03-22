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

type LocalStackState = {
  mode?: 'lite' | 'full';
  backend?: 'lite' | 'supabase';
  web_url?: string;
  processes?: Array<{ name?: string; pid?: number }>;
};

type RecommendationQueueState = {
  items?: Array<{
    id: string;
    status?: 'open' | 'accepted' | 'dismissed';
    source_kind?: 'run' | 'session';
    source_id?: string;
    title?: string;
    impact?: 'low' | 'medium' | 'high';
    estimated_token_savings?: number;
    estimated_cost_savings_usd?: number;
    provider?: string;
    model?: string;
  }>;
};

type CostPolicyFile = {
  default_profile?: string;
  profiles?: Record<
    string,
    {
      description?: string;
      model_preference?: 'balanced' | 'quality' | 'cost';
      budget_tokens?: number;
      budget_usd?: number;
      max_context_units?: number;
      hard_stop?: boolean;
    }
  >;
};

export type LocalControlPlaneData = {
  project_root?: string;
  stack: {
    mode: 'lite' | 'full';
    backend: 'lite' | 'supabase';
    web_url?: string;
    process_count: number;
  };
  totals: {
    recent_runs: number;
    imported_sessions: number;
    total_tokens: number;
    cached_tokens: number;
    savings_tokens: number;
  };
  recommendation_queue: {
    open: number;
    accepted: number;
    dismissed: number;
    estimated_token_savings: number;
    estimated_cost_savings_usd: number;
    items: Array<{
      id: string;
      title: string;
      impact: 'low' | 'medium' | 'high';
      status: 'open' | 'accepted' | 'dismissed';
      source_kind: 'run' | 'session';
      source_id: string;
      estimated_token_savings: number;
      estimated_cost_savings_usd: number;
      provider?: string;
      model?: string;
    }>;
  };
  cost_policy: {
    default_profile: string;
    profiles: Array<{
      name: string;
      description: string;
      model_preference: 'balanced' | 'quality' | 'cost';
      budget_tokens?: number;
      budget_usd?: number;
      max_context_units?: number;
      hard_stop: boolean;
    }>;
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
  const stack = await readJson<LocalStackState>(path.join(projectRoot, '.cad', 'local', 'stack.json'));
  const recommendationQueue = await readJson<RecommendationQueueState>(
    path.join(projectRoot, '.cad', 'recommendations', 'queue.json')
  );
  const costPolicy = await readJson<CostPolicyFile>(path.join(projectRoot, '.cad', 'cost-policy.json'));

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

  const queueItems =
    recommendationQueue?.items
      ?.map((item) => ({
        id: item.id,
        title: item.title ?? item.id,
        impact: item.impact ?? 'medium',
        status: item.status ?? 'open',
        source_kind: item.source_kind ?? 'run',
        source_id: item.source_id ?? 'unknown',
        estimated_token_savings: toNumber(item.estimated_token_savings),
        estimated_cost_savings_usd: Number(
          toNumber(item.estimated_cost_savings_usd).toFixed(6)
        ),
        ...(item.provider ? { provider: item.provider } : {}),
        ...(item.model ? { model: item.model } : {})
      }))
      .sort(
        (left, right) =>
          ({ open: 0, accepted: 1, dismissed: 2 })[left.status] -
            ({ open: 0, accepted: 1, dismissed: 2 })[right.status] ||
          right.estimated_token_savings - left.estimated_token_savings ||
          left.id.localeCompare(right.id)
      ) ?? [];

  const builtInProfiles: LocalControlPlaneData['cost_policy']['profiles'] = [
    {
      name: 'safe',
      description: 'Stops early when the estimated run exceeds a conservative budget.',
      model_preference: 'balanced' as const,
      budget_tokens: 6_000,
      budget_usd: 0.05,
      max_context_units: 8,
      hard_stop: true
    },
    {
      name: 'balanced',
      description: 'Default solo-developer profile for routine local agent work.',
      model_preference: 'balanced' as const,
      budget_tokens: 12_000,
      budget_usd: 0.12,
      max_context_units: 12,
      hard_stop: false
    },
    {
      name: 'lean',
      description: 'Routes toward cheaper execution and tighter context limits.',
      model_preference: 'cost' as const,
      budget_tokens: 8_000,
      budget_usd: 0.06,
      max_context_units: 8,
      hard_stop: true
    }
  ];

  const mergedProfiles = new Map(builtInProfiles.map((entry) => [entry.name, entry]));
  for (const [name, profile] of Object.entries(costPolicy?.profiles ?? {})) {
    mergedProfiles.set(name, {
      name,
      description: profile.description ?? `Custom profile ${name}`,
      model_preference: profile.model_preference ?? 'balanced',
      ...(profile.budget_tokens ? { budget_tokens: profile.budget_tokens } : {}),
      ...(profile.budget_usd ? { budget_usd: profile.budget_usd } : {}),
      ...(profile.max_context_units ? { max_context_units: profile.max_context_units } : {}),
      hard_stop: Boolean(profile.hard_stop)
    });
  }

  return {
    project_root: projectRoot,
    stack: {
      mode: stack?.mode ?? 'full',
      backend: stack?.backend ?? 'supabase',
      ...(stack?.web_url ? { web_url: stack.web_url } : {}),
      process_count: stack?.processes?.length ?? 0
    },
    totals: {
      recent_runs: recentRuns.length,
      imported_sessions: importedSessions.length,
      total_tokens: totalTokens,
      cached_tokens: cachedTokens,
      savings_tokens: savingsTokens
    },
    recommendation_queue: {
      open: queueItems.filter((item) => item.status === 'open').length,
      accepted: queueItems.filter((item) => item.status === 'accepted').length,
      dismissed: queueItems.filter((item) => item.status === 'dismissed').length,
      estimated_token_savings: queueItems
        .filter((item) => item.status === 'open')
        .reduce((sum, item) => sum + item.estimated_token_savings, 0),
      estimated_cost_savings_usd: Number(
        queueItems
          .filter((item) => item.status === 'open')
          .reduce((sum, item) => sum + item.estimated_cost_savings_usd, 0)
          .toFixed(6)
      ),
      items: queueItems.filter((item) => item.status === 'open').slice(0, 8)
    },
    cost_policy: {
      default_profile: costPolicy?.default_profile ?? 'balanced',
      profiles: [...mergedProfiles.values()].sort((left, right) =>
        left.name.localeCompare(right.name)
      )
    },
    provider_mix: [...providerMix.entries()]
      .map(([provider, count]) => ({ provider, count }))
      .sort((left, right) => right.count - left.count || left.provider.localeCompare(right.provider)),
    recent_runs: recentRuns,
    imported_sessions: importedSessions.slice(0, 8)
  };
}
