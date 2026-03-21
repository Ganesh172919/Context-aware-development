/**
 * Minimal Cloud API client used by `cad cloud ...`.
 */
import { gunzipSync, gzipSync } from 'node:zlib';
import { CloudV1, CloudV2, CloudV3, parseWithSchema } from '@contextos/contracts';
import { z, type ZodType } from 'zod';
import { isKnownCloudV2Operation } from './generated/cloudV2Manifest.js';
import { isKnownCloudV3Operation } from './generated/cloudV3Manifest.js';

export type CloudProject = import('@contextos/contracts').CloudProject;

export type CloudAgentRunStatus = import('@contextos/contracts').AgentRunStatus;

export type CloudAgentRun = import('@contextos/contracts').AgentRun;

export type CloudAgentRunTask = import('@contextos/contracts').AgentRunTaskRow;

export type CloudCreateAgentRunResponse = import('@contextos/contracts').CreateAgentRunResponse;

export type CloudGetAgentRunResponse = import('@contextos/contracts').GetAgentRunResponse;

export type CloudAgentRunArtifactKind = 'patch.diff' | 'evidence.json';

export type CloudUsageSummary = import('@contextos/contracts').CloudUsageSummary;

export type CloudUsageEvent = import('@contextos/contracts').UsageEventRow;

export type CloudUsageEventIngestInput = {
  projectId?: string;
  endpoint: string;
  idempotencyKey?: string;
  statusCode?: number;
  requestCount?: number;
  inputTokens?: number;
  outputTokens?: number;
  computeMillis?: number;
  storageBytes?: number;
  pluginExecutions?: number;
  metadata?: Record<string, unknown>;
  occurredAt?: string;
};

export type CloudUsageEventIngestResponse = import('@contextos/contracts').UsageEventIngestResponse;

export type CloudBillingSubscription = import('@contextos/contracts').CloudBillingSubscription;

export type CloudBillingUsageWindow = import('@contextos/contracts').CloudBillingUsageWindow;

export type CloudEntitlementsSnapshot = import('@contextos/contracts').CloudEntitlementsSnapshot;

export type CloudRecommendation = import('@contextos/contracts').Recommendation;

export type CloudPlugin = import('@contextos/contracts').CloudPlugin;

export type CloudApiVersion = 'v2' | 'v3';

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
    apiVersion?: CloudApiVersion;
  }): Promise<CloudAgentRun[]>;
  createAgentRun(input: {
    projectId: string;
    requirement: string;
    modelPreference?: 'balanced' | 'quality' | 'cost';
    metadata?: Record<string, unknown>;
    apiVersion?: CloudApiVersion;
  }): Promise<CloudCreateAgentRunResponse>;
  getAgentRun(
    runId: string,
    options?: { apiVersion?: CloudApiVersion }
  ): Promise<CloudGetAgentRunResponse>;
  downloadAgentRunArtifact(
    runId: string,
    kind: CloudAgentRunArtifactKind,
    options?: { attempt?: number }
  ): Promise<{
    bytes: Buffer;
    kind: CloudAgentRunArtifactKind;
    attempt: number;
    artifact_sha256: string | null;
    artifact_size_bytes: number | null;
    content_type: string | null;
  }>;
  getUsageSummary(month?: string): Promise<CloudUsageSummary>;
  listUsageEvents(options?: {
    projectId?: string;
    from?: string;
    to?: string;
    limit?: number;
    apiVersion?: CloudApiVersion;
  }): Promise<CloudUsageEvent[]>;
  ingestUsageEvent(
    input: CloudUsageEventIngestInput,
    options?: { apiVersion?: CloudApiVersion }
  ): Promise<CloudUsageEventIngestResponse>;
  getBillingSubscription(): Promise<CloudBillingSubscription>;
  getBillingUsage(options?: { month?: string; months?: number }): Promise<CloudBillingUsageWindow>;
  getEntitlements(): Promise<CloudEntitlementsSnapshot>;
  listRecommendations(options?: { limit?: number }): Promise<CloudRecommendation[]>;
  listPlugins(options?: {
    visibility?: 'private' | 'public' | 'all';
    limit?: number;
  }): Promise<CloudPlugin[]>;
  publishPlugin(input: {
    name: string;
    version: string;
    visibility?: 'private' | 'public';
    description?: string;
    manifest?: Record<string, unknown>;
    artifactBase64?: string;
    entrypoint?: string;
    capabilities?: Record<string, unknown>;
    apiVersion?: CloudApiVersion;
  }): Promise<CloudPlugin>;
  downloadPluginArtifact(pluginId: string): Promise<{
    bytes: Buffer;
    artifact_sha256: string | null;
    artifact_size_bytes: number | null;
    artifact_signature: string | null;
    artifact_signing_public_key: string | null;
    artifact_signing_algorithm: string | null;
    version: string | null;
    entrypoint: string | null;
  }>;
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

function resolveVersionedPath(options: {
  v2Path: string;
  v3Path: string;
  version: CloudApiVersion | undefined;
}): string {
  return options.version === 'v3' ? options.v3Path : options.v2Path;
}

function assertKnownOperation(method: 'GET' | 'POST', path: string): void {
  if (path.startsWith('/api/v2/')) {
    if (!isKnownCloudV2Operation(method, path)) {
      throw new Error(`Unknown Cloud v2 operation: ${method} ${path}`);
    }
    return;
  }
  if (path.startsWith('/api/v3/')) {
    if (!isKnownCloudV3Operation(method, path)) {
      throw new Error(`Unknown Cloud v3 operation: ${method} ${path}`);
    }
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
  const InstallPluginResponseSchema = z
    .object({
      ok: z.boolean(),
      install_id: z.number().int().min(1),
      installed_at: z.string().datetime({ offset: true })
    })
    .strict();

  async function getJson(path: string): Promise<unknown> {
    assertKnownOperation('GET', path);
    const url = joinUrl(options.baseUrl, path);
    const res = await fetch(url, { method: 'GET', headers: { ...authHeader } });
    if (!res.ok) throw new Error(await readErrorBody(res));
    return (await res.json()) as unknown;
  }

  async function postJson(path: string, body: unknown): Promise<unknown> {
    assertKnownOperation('POST', path);
    const url = joinUrl(options.baseUrl, path);
    const res = await fetch(url, {
      method: 'POST',
      headers: { ...authHeader, 'content-type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (!res.ok) throw new Error(await readErrorBody(res));
    return (await res.json()) as unknown;
  }

  async function getBinary(path: string): Promise<{ res: Response; buf: Buffer }> {
    assertKnownOperation('GET', path);
    const url = joinUrl(options.baseUrl, path);
    const res = await fetch(url, { method: 'GET', headers: { ...authHeader } });
    if (!res.ok) throw new Error(await readErrorBody(res));
    const buf = Buffer.from(await res.arrayBuffer());
    return { res, buf };
  }

  async function getJsonParsed<T>(path: string, schema: ZodType<T>): Promise<T> {
    return parseWithSchema(schema, await getJson(path), { label: path });
  }

  async function postJsonParsed<T>(path: string, body: unknown, schema: ZodType<T>): Promise<T> {
    return parseWithSchema(schema, await postJson(path, body), { label: path });
  }

  async function getJsonWithQueryParsed<T>(
    path: string,
    query: Record<string, string | number | undefined>,
    schema: ZodType<T>
  ): Promise<T> {
    return await getJsonParsed(withQuery(path, query), schema);
  }

  return {
    async ping() {
      const url = joinUrl(options.baseUrl, '/api/v1/ping');
      const res = await fetch(url, { method: 'GET' });
      if (!res.ok) throw new Error(await readErrorBody(res));
    },

    async listProjects() {
      const data = await getJsonParsed('/api/v1/projects', CloudV1.CloudListProjectsResponseSchema);
      return data.projects;
    },

    async createProject(name: string) {
      const body = parseWithSchema(
        CloudV1.CloudCreateProjectRequestSchema,
        { name },
        { label: 'createProject' }
      );
      return await postJsonParsed('/api/v1/projects', body, CloudV1.CloudProjectSchema);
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
      const runsPath = resolveVersionedPath({
        v2Path: '/api/v2/agent/runs',
        v3Path: '/api/v3/agent/runs',
        version: optionsInput?.apiVersion
      });
      const data = await getJsonWithQueryParsed(
        runsPath,
        {
          project_id: optionsInput?.projectId,
          status: optionsInput?.status,
          limit: optionsInput?.limit
        },
        CloudV3.ListAgentRunsResponseSchema
      );
      return data.runs;
    },

    async createAgentRun(input) {
      const runsPath = resolveVersionedPath({
        v2Path: '/api/v2/agent/runs',
        v3Path: '/api/v3/agent/runs',
        version: input.apiVersion
      });
      const body = parseWithSchema(
        CloudV3.CreateAgentRunRequestSchema,
        {
          project_id: input.projectId,
          requirement: input.requirement,
          model_preference: input.modelPreference,
          metadata: input.metadata
        },
        { label: 'createAgentRun' }
      );
      return await postJsonParsed(runsPath, body, CloudV3.CreateAgentRunResponseSchema);
    },

    async getAgentRun(runId: string, optionsInput) {
      const getPath = resolveVersionedPath({
        v2Path: `/api/v2/agent/runs/${encodeURIComponent(runId)}`,
        v3Path: `/api/v3/agent/runs/${encodeURIComponent(runId)}`,
        version: optionsInput?.apiVersion
      });
      return await getJsonParsed(getPath, CloudV3.GetAgentRunResponseSchema);
    },

    async downloadAgentRunArtifact(runId, kind, optionsInput) {
      const attempt = Math.max(1, Math.min(20, Math.floor(Number(optionsInput?.attempt ?? 1))));
      const { res, buf } = await getBinary(
        withQuery(
          `/api/v3/agent/runs/${encodeURIComponent(runId)}/artifacts/${encodeURIComponent(kind)}`,
          { attempt }
        )
      );

      const sha = res.headers.get('x-contextos-artifact-sha256');
      const sizeRaw = res.headers.get('x-contextos-artifact-size');
      const size = sizeRaw ? Number(sizeRaw) : null;
      const contentType = res.headers.get('content-type');

      return {
        bytes: buf,
        kind,
        attempt,
        artifact_sha256: sha?.trim() || null,
        artifact_size_bytes: Number.isFinite(size) && size !== null ? size : null,
        content_type: contentType?.trim() || null
      };
    },

    async getUsageSummary(month?: string) {
      return await getJsonWithQueryParsed(
        '/api/v2/usage/summary',
        { month },
        CloudV2.CloudUsageSummarySchema
      );
    },

    async listUsageEvents(optionsInput) {
      const eventsPath = resolveVersionedPath({
        v2Path: '/api/v2/usage/events',
        v3Path: '/api/v3/usage/events',
        version: optionsInput?.apiVersion
      });
      const data = await getJsonWithQueryParsed(
        eventsPath,
        {
          project_id: optionsInput?.projectId,
          from: optionsInput?.from,
          to: optionsInput?.to,
          limit: optionsInput?.limit
        },
        CloudV3.UsageEventsListResponseSchema
      );
      return data.events;
    },

    async ingestUsageEvent(input, optionsInput) {
      const eventsPath = resolveVersionedPath({
        v2Path: '/api/v2/usage/events',
        v3Path: '/api/v3/usage/events',
        version: optionsInput?.apiVersion
      });
      const body = parseWithSchema(
        CloudV3.UsageEventIngestRequestSchema,
        {
          project_id: input.projectId,
          endpoint: input.endpoint,
          idempotency_key: input.idempotencyKey,
          status_code: input.statusCode,
          request_count: input.requestCount,
          input_tokens: input.inputTokens,
          output_tokens: input.outputTokens,
          compute_millis: input.computeMillis,
          storage_bytes: input.storageBytes,
          plugin_executions: input.pluginExecutions,
          metadata: input.metadata,
          occurred_at: input.occurredAt
        },
        { label: 'ingestUsageEvent' }
      );
      return await postJsonParsed(eventsPath, body, CloudV3.UsageEventIngestResponseSchema);
    },

    async getBillingSubscription() {
      return await getJsonParsed(
        '/api/v2/billing/subscription',
        CloudV2.CloudBillingSubscriptionSchema
      );
    },

    async getBillingUsage(optionsInput) {
      return await getJsonWithQueryParsed(
        '/api/v2/billing/usage',
        {
          month: optionsInput?.month,
          months: optionsInput?.months
        },
        CloudV2.CloudBillingUsageWindowSchema
      );
    },

    async getEntitlements() {
      return await getJsonParsed(
        '/api/v3/billing/entitlements',
        CloudV3.CloudEntitlementsSnapshotSchema
      );
    },

    async listRecommendations(optionsInput) {
      const data = await getJsonWithQueryParsed(
        '/api/v3/recommendations',
        {
          limit: optionsInput?.limit
        },
        CloudV3.CloudRecommendationsListResponseSchema
      );
      return data.recommendations;
    },

    async listPlugins(optionsInput) {
      const data = await getJsonWithQueryParsed(
        '/api/v2/plugins',
        {
          visibility: optionsInput?.visibility,
          limit: optionsInput?.limit
        },
        CloudV2.CloudListPluginsResponseSchema
      );
      return data.plugins;
    },

    async publishPlugin(input) {
      const publishPath = resolveVersionedPath({
        v2Path: '/api/v2/plugins',
        v3Path: '/api/v3/plugins/publish',
        version: input.apiVersion
      });
      const data = await postJsonParsed(
        publishPath,
        {
          name: input.name,
          version: input.version,
          visibility: input.visibility ?? 'private',
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.manifest !== undefined ? { manifest: input.manifest } : {}),
          ...(input.artifactBase64 !== undefined ? { artifact_base64: input.artifactBase64 } : {}),
          ...(input.entrypoint !== undefined ? { entrypoint: input.entrypoint } : {}),
          ...(input.capabilities !== undefined ? { capabilities: input.capabilities } : {})
        },
        CloudV2.CloudPublishPluginResponseSchema
      );
      return data.plugin;
    },

    async downloadPluginArtifact(pluginId: string) {
      const { res, buf } = await getBinary(
        `/api/v3/plugins/${encodeURIComponent(pluginId)}/artifact`
      );

      const sha = res.headers.get('x-contextos-artifact-sha256');
      const sizeRaw = res.headers.get('x-contextos-artifact-size');
      const size = sizeRaw ? Number(sizeRaw) : null;
      const version = res.headers.get('x-contextos-plugin-version');
      const entrypoint = res.headers.get('x-contextos-plugin-entrypoint');
      const signature = res.headers.get('x-contextos-artifact-signature');
      const signingPublicKey = res.headers.get('x-contextos-artifact-signing-public-key');
      const signingAlgorithm = res.headers.get('x-contextos-artifact-signing-algorithm');

      return {
        bytes: buf,
        artifact_sha256: sha?.trim() || null,
        artifact_size_bytes: Number.isFinite(size) && size !== null ? size : null,
        artifact_signature: signature?.trim() || null,
        artifact_signing_public_key: signingPublicKey?.trim() || null,
        artifact_signing_algorithm: signingAlgorithm?.trim() || null,
        version: version?.trim() || null,
        entrypoint: entrypoint?.trim() || null
      };
    },

    async installPlugin(input) {
      return await postJsonParsed(
        `/api/v2/plugins/${encodeURIComponent(input.pluginId)}/install`,
        {
          project_id: input.projectId
        },
        InstallPluginResponseSchema
      );
    }
  };
}
