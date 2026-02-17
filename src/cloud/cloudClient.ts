/**
 * Minimal Cloud API client used by `cad cloud ...`.
 */
import { gunzipSync, gzipSync } from 'node:zlib';
import { isKnownCloudV2Operation } from './generated/cloudV2Manifest.js';

export type CloudProject = {
  id: string;
  name: string;
  created_at: string;
};

export type CloudAgentRunStatus = 'queued' | 'running' | 'completed' | 'failed' | 'canceled';

export type CloudAgentRun = {
  id: string;
  project_id: string;
  requirement: string;
  status: CloudAgentRunStatus;
  model_provider: string;
  model_name: string;
  model_preference?: string;
  created_at: string;
  updated_at: string;
  started_at?: string | null;
  completed_at?: string | null;
  error?: string | null;
};

export type CloudAgentRunTask = {
  id: string;
  task_order: number;
  phase: string;
  title: string;
  details: Record<string, unknown>;
  status: string;
  output?: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
  started_at?: string | null;
  completed_at?: string | null;
};

export type CloudUsageSummary = {
  month_bucket: string;
  totals: Record<string, number>;
  monthly_api_requests: number;
  billed_amount_cents: number;
  usage_by_metric: Record<
    string,
    { quantity: number; unit_cost_micros: number; amount_cents: number }
  >;
  quota: Record<string, number>;
};

export type CloudUsageEvent = {
  id: number;
  project_id: string | null;
  endpoint: string;
  status_code: number;
  request_count: number;
  input_tokens: number;
  output_tokens: number;
  compute_millis: number;
  storage_bytes: number;
  plugin_executions: number;
  metadata: Record<string, unknown>;
  occurred_at: string;
  created_at: string;
};

export type CloudBillingSubscription = {
  subscription: {
    plan: string;
    status: string;
    current_period_end?: string | null;
    stripe_customer_id?: string | null;
    stripe_subscription_id?: string | null;
    updated_at?: string | null;
  };
  entitlements: Record<string, unknown>;
  month_bucket: string;
  metered_usage_cents: number;
};

export type CloudBillingUsageWindow = {
  requested_month: string;
  window_months: number;
  months: Array<{
    month_bucket: string;
    metrics: Array<Record<string, unknown>>;
    subtotal_cents: number;
  }>;
  total_cents: number;
};

export type CloudPlugin = {
  id: string;
  org_id: string;
  name: string;
  version: string;
  visibility: 'private' | 'public';
  description: string;
  manifest: Record<string, unknown>;
  status: string;
  created_at: string;
  updated_at: string;
};

export type CloudClient = {
  ping(): Promise<void>;
  listProjects(): Promise<CloudProject[]>;
  createProject(name: string): Promise<CloudProject>;
  uploadBundle(projectId: string, json: string): Promise<{ hash: string; stored_at: string }>;
  downloadLatestBundle(projectId: string): Promise<{ hash: string | null; json: string }>;
  uploadMetrics(projectId: string, snapshot: unknown): Promise<void>;
  listAgentRuns(options?: {
    projectId?: string;
    status?: CloudAgentRunStatus;
    limit?: number;
  }): Promise<CloudAgentRun[]>;
  createAgentRun(input: {
    projectId: string;
    requirement: string;
    modelPreference?: 'balanced' | 'quality' | 'cost';
    metadata?: Record<string, unknown>;
  }): Promise<{ run: CloudAgentRun; tasks: Array<Record<string, unknown>> }>;
  getAgentRun(runId: string): Promise<{ run: CloudAgentRun; tasks: CloudAgentRunTask[] }>;
  getUsageSummary(month?: string): Promise<CloudUsageSummary>;
  listUsageEvents(options?: {
    projectId?: string;
    from?: string;
    to?: string;
    limit?: number;
  }): Promise<CloudUsageEvent[]>;
  getBillingSubscription(): Promise<CloudBillingSubscription>;
  getBillingUsage(options?: { month?: string; months?: number }): Promise<CloudBillingUsageWindow>;
  listPlugins(options?: { visibility?: 'private' | 'public' | 'all'; limit?: number }): Promise<CloudPlugin[]>;
  publishPlugin(input: {
    name: string;
    version: string;
    visibility?: 'private' | 'public';
    description?: string;
    manifest?: Record<string, unknown>;
  }): Promise<CloudPlugin>;
  installPlugin(input: { pluginId: string; projectId: string }): Promise<{
    ok: boolean;
    install_id: number;
    installed_at: string;
  }>;
};

type CloudClientOptions = {
  baseUrl: string;
  apiKey: string;
};

function joinUrl(baseUrl: string, path: string): string {
  const base = new URL(baseUrl);
  const clean = path.startsWith('/') ? path.slice(1) : path;
  return new URL(clean, base).toString();
}

function withQuery(path: string, query?: Record<string, string | number | undefined>): string {
  if (!query) return path;
  const url = new URL(path, 'http://local.test');
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    const raw = String(value).trim();
    if (raw.length === 0) continue;
    url.searchParams.set(key, raw);
  }
  const pathname = url.pathname.startsWith('/') ? url.pathname : `/${url.pathname}`;
  const qs = url.searchParams.toString();
  return qs.length > 0 ? `${pathname}?${qs}` : pathname;
}

function assertKnownV2(method: 'GET' | 'POST', path: string): void {
  if (!path.startsWith('/api/v2/')) return;
  if (!isKnownCloudV2Operation(method, path)) {
    throw new Error(`Unknown Cloud v2 operation: ${method} ${path}`);
  }
}

async function readErrorBody(response: Response): Promise<string> {
  try {
    const text = await response.text();
    if (!text) return `${response.status} ${response.statusText}`;
    try {
      const json = JSON.parse(text) as { error?: string };
      return json.error ?? text;
    } catch {
      return text;
    }
  } catch {
    return `${response.status} ${response.statusText}`;
  }
}

export function createCloudClient(options: CloudClientOptions): CloudClient {
  const authHeader = { authorization: `Bearer ${options.apiKey}` };

  async function getJson<T>(path: string): Promise<T> {
    assertKnownV2('GET', path);
    const url = joinUrl(options.baseUrl, path);
    const res = await fetch(url, { method: 'GET', headers: { ...authHeader } });
    if (!res.ok) throw new Error(await readErrorBody(res));
    return (await res.json()) as T;
  }

  async function postJson<T>(path: string, body: unknown): Promise<T> {
    assertKnownV2('POST', path);
    const url = joinUrl(options.baseUrl, path);
    const res = await fetch(url, {
      method: 'POST',
      headers: { ...authHeader, 'content-type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (!res.ok) throw new Error(await readErrorBody(res));
    return (await res.json()) as T;
  }

  async function getJsonWithQuery<T>(
    path: string,
    query?: Record<string, string | number | undefined>
  ): Promise<T> {
    return await getJson<T>(withQuery(path, query));
  }

  return {
    async ping() {
      const url = joinUrl(options.baseUrl, '/api/v1/ping');
      const res = await fetch(url, { method: 'GET' });
      if (!res.ok) throw new Error(await readErrorBody(res));
    },

    async listProjects() {
      const data = await getJson<{ projects: CloudProject[] }>('/api/v1/projects');
      return data.projects ?? [];
    },

    async createProject(name: string) {
      return await postJson<CloudProject>('/api/v1/projects', { name });
    },

    async uploadBundle(projectId: string, json: string) {
      const url = joinUrl(
        options.baseUrl,
        `/api/v1/projects/${encodeURIComponent(projectId)}/bundles`
      );
      const gz = gzipSync(Buffer.from(json, 'utf8'));
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          ...authHeader,
          'content-type': 'application/json',
          'content-encoding': 'gzip'
        },
        body: gz
      });
      if (!res.ok) throw new Error(await readErrorBody(res));
      const payload = (await res.json()) as { hash?: string; stored_at?: string };
      if (!payload.hash || !payload.stored_at) throw new Error('Invalid response from server');
      return { hash: payload.hash, stored_at: payload.stored_at };
    },

    async downloadLatestBundle(projectId: string) {
      const url = joinUrl(
        options.baseUrl,
        `/api/v1/projects/${encodeURIComponent(projectId)}/bundles/latest`
      );
      const res = await fetch(url, { method: 'GET', headers: { ...authHeader } });
      if (!res.ok) throw new Error(await readErrorBody(res));
      const buf = Buffer.from(await res.arrayBuffer());
      const json = Buffer.from(gunzipSync(buf)).toString('utf8');
      const hash = res.headers.get('x-contextos-bundle-hash');
      return { hash, json };
    },

    async uploadMetrics(projectId: string, snapshot: unknown) {
      await postJson(`/api/v1/projects/${encodeURIComponent(projectId)}/metrics`, snapshot);
    },

    async listAgentRuns(optionsInput) {
      const data = await getJsonWithQuery<{ runs?: CloudAgentRun[] }>('/api/v2/agent/runs', {
        project_id: optionsInput?.projectId,
        status: optionsInput?.status,
        limit: optionsInput?.limit
      });
      return data.runs ?? [];
    },

    async createAgentRun(input) {
      return await postJson('/api/v2/agent/runs', {
        project_id: input.projectId,
        requirement: input.requirement,
        model_preference: input.modelPreference,
        metadata: input.metadata
      });
    },

    async getAgentRun(runId: string) {
      return await getJson(`/api/v2/agent/runs/${encodeURIComponent(runId)}`);
    },

    async getUsageSummary(month?: string) {
      return await getJsonWithQuery('/api/v2/usage/summary', { month });
    },

    async listUsageEvents(optionsInput) {
      const data = await getJsonWithQuery<{ events?: CloudUsageEvent[] }>('/api/v2/usage/events', {
        project_id: optionsInput?.projectId,
        from: optionsInput?.from,
        to: optionsInput?.to,
        limit: optionsInput?.limit
      });
      return data.events ?? [];
    },

    async getBillingSubscription() {
      return await getJson('/api/v2/billing/subscription');
    },

    async getBillingUsage(optionsInput) {
      return await getJsonWithQuery('/api/v2/billing/usage', {
        month: optionsInput?.month,
        months: optionsInput?.months
      });
    },

    async listPlugins(optionsInput) {
      const data = await getJsonWithQuery<{ plugins?: CloudPlugin[] }>('/api/v2/plugins', {
        visibility: optionsInput?.visibility,
        limit: optionsInput?.limit
      });
      return data.plugins ?? [];
    },

    async publishPlugin(input) {
      const data = await postJson<{ plugin?: CloudPlugin }>('/api/v2/plugins', {
        name: input.name,
        version: input.version,
        visibility: input.visibility ?? 'private',
        description: input.description,
        manifest: input.manifest ?? {}
      });
      if (!data.plugin) throw new Error('Invalid response from server');
      return data.plugin;
    },

    async installPlugin(input) {
      return await postJson(
        `/api/v2/plugins/${encodeURIComponent(input.pluginId)}/install`,
        { project_id: input.projectId }
      );
    }
  };
}
