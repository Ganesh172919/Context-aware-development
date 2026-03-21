import { CloudV3, parseWithSchema } from '@contextos/contracts';
import type { ZodType } from 'zod';
import { isKnownCloudV3Operation } from '../cloud/generated/cloudV3Manifest.js';

export type RunnerRegisterResponse = import('@contextos/contracts').RunnerRegisterResponse;

export type RunnerHeartbeatResponse = import('@contextos/contracts').RunnerHeartbeatResponse;

export type RunnerClaimResponse = import('@contextos/contracts').RunnerClaimResponse;

export type RunnerReportResponse = import('@contextos/contracts').RunnerReportResponse;

export type RunnerProgressResponse = import('@contextos/contracts').RunnerProgressResponse;

type RunnerClientOptions = {
  baseUrl: string;
  apiKey?: string;
  runnerToken?: string;
};

function joinUrl(baseUrl: string, path: string): string {
  const base = new URL(baseUrl);
  const clean = path.startsWith('/') ? path.slice(1) : path;
  return new URL(clean, base).toString();
}

function assertKnownOperation(method: 'GET' | 'POST', path: string): void {
  if (!path.startsWith('/api/v3/')) return;
  if (!isKnownCloudV3Operation(method, path)) {
    throw new Error(`Unknown Cloud v3 operation: ${method} ${path}`);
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

export function createRunnerClient(options: RunnerClientOptions): {
  register(input: {
    name: string;
    projectId: string;
    capabilities?: Record<string, unknown>;
  }): Promise<RunnerRegisterResponse>;
  heartbeat(): Promise<RunnerHeartbeatResponse>;
  claim(input?: { limit?: number }): Promise<RunnerClaimResponse>;
  downloadPluginArtifact(input: { pluginId: string }): Promise<{
    bytes: Buffer;
    artifact_sha256: string | null;
    artifact_size_bytes: number | null;
    artifact_signature: string | null;
    artifact_signing_public_key: string | null;
    artifact_signing_algorithm: string | null;
    version: string | null;
    entrypoint: string | null;
  }>;
  progress(input: {
    runId: string;
    attempt?: number;
    phase: string;
    pct: number;
    message?: string;
  }): Promise<RunnerProgressResponse>;
  report(input: {
    assignmentId: number;
    runId: string;
    attempt: number;
    status: 'completed' | 'failed';
    localRunId?: string;
    error?: string;
    result?: Record<string, unknown>;
    patchDiff?: string;
    evidence?: Record<string, unknown>;
    usage?: {
      requestCount?: number;
      inputTokens?: number;
      outputTokens?: number;
      computeMillis?: number;
      storageBytes?: number;
      pluginExecutions?: number;
    };
    appliedToProject?: boolean;
    applyError?: string;
  }): Promise<RunnerReportResponse>;
} {
  const apiAuthHeader = options.apiKey ? { authorization: `Bearer ${options.apiKey}` } : null;
  const runnerAuthHeader = options.runnerToken
    ? { authorization: `Bearer ${options.runnerToken}` }
    : null;

  async function postJson(path: string, body: unknown, auth: 'api' | 'runner'): Promise<unknown> {
    assertKnownOperation('POST', path);
    const url = joinUrl(options.baseUrl, path);
    const headers = auth === 'api' ? apiAuthHeader : runnerAuthHeader;
    if (!headers)
      throw new Error(`Missing ${auth === 'api' ? 'apiKey' : 'runnerToken'} in client options.`);
    const res = await fetch(url, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (!res.ok) throw new Error(await readErrorBody(res));
    return (await res.json()) as unknown;
  }

  async function postJsonParsed<T>(
    path: string,
    body: unknown,
    schema: ZodType<T>,
    auth: 'api' | 'runner'
  ): Promise<T> {
    return parseWithSchema(schema, await postJson(path, body, auth), { label: path });
  }

  async function getBinary(
    path: string,
    auth: 'api' | 'runner'
  ): Promise<{ res: Response; buf: Buffer }> {
    assertKnownOperation('GET', path);
    const url = joinUrl(options.baseUrl, path);
    const headers = auth === 'api' ? apiAuthHeader : runnerAuthHeader;
    if (!headers)
      throw new Error(`Missing ${auth === 'api' ? 'apiKey' : 'runnerToken'} in client options.`);
    const res = await fetch(url, { method: 'GET', headers });
    if (!res.ok) throw new Error(await readErrorBody(res));
    const buf = Buffer.from(await res.arrayBuffer());
    return { res, buf };
  }

  return {
    async register(input) {
      const body = parseWithSchema(
        CloudV3.RunnerRegisterRequestSchema,
        {
          name: input.name,
          project_id: input.projectId,
          capabilities: input.capabilities ?? {}
        },
        { label: 'runner.register' }
      );
      return await postJsonParsed(
        '/api/v3/runners/register',
        body,
        CloudV3.RunnerRegisterResponseSchema,
        'api'
      );
    },

    async heartbeat() {
      const body = parseWithSchema(
        CloudV3.RunnerHeartbeatRequestSchema,
        { status: 'active' },
        { label: 'runner.heartbeat' }
      );
      return await postJsonParsed(
        '/api/v3/runners/heartbeat',
        body,
        CloudV3.RunnerHeartbeatResponseSchema,
        'runner'
      );
    },

    async claim(input) {
      const body = parseWithSchema(
        CloudV3.RunnerClaimRequestSchema,
        { limit: input?.limit ?? 5 },
        { label: 'runner.claim' }
      );
      return await postJsonParsed(
        '/api/v3/runners/claim',
        body,
        CloudV3.RunnerClaimResponseSchema,
        'runner'
      );
    },

    async downloadPluginArtifact(input) {
      const pluginId = input.pluginId.trim();
      if (!pluginId) throw new Error('pluginId is required');

      const { res, buf } = await getBinary(
        `/api/v3/plugins/${encodeURIComponent(pluginId)}/artifact`,
        'runner'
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

    async progress(input) {
      const body = parseWithSchema(
        CloudV3.RunnerProgressRequestSchema,
        {
          run_id: input.runId,
          attempt: input.attempt ?? 1,
          phase: input.phase,
          pct: input.pct,
          message: input.message ?? ''
        },
        { label: 'runner.progress' }
      );
      return await postJsonParsed(
        '/api/v3/runners/progress',
        body,
        CloudV3.RunnerProgressResponseSchema,
        'runner'
      );
    },

    async report(input) {
      const body = parseWithSchema(
        CloudV3.RunnerReportRequestSchema,
        {
          assignment_id: input.assignmentId,
          run_id: input.runId,
          attempt: input.attempt,
          status: input.status,
          local_run_id: input.localRunId,
          error: input.error,
          result: input.result,
          patch_diff: input.patchDiff,
          evidence: input.evidence,
          usage: input.usage,
          applied_to_project: input.appliedToProject,
          apply_error: input.applyError
        },
        { label: 'runner.report' }
      );
      return await postJsonParsed(
        '/api/v3/runners/report',
        body,
        CloudV3.RunnerReportResponseSchema,
        'runner'
      );
    }
  };
}
