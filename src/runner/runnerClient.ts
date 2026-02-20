import { isKnownCloudV3Operation } from '../cloud/generated/cloudV3Manifest.js';

export type RunnerRegisterResponse = {
  runner: {
    id: string;
    org_id: string;
    project_id: string | null;
    name: string;
    status: string;
    capabilities: Record<string, unknown>;
    last_heartbeat_at: string | null;
    created_at: string;
    updated_at: string;
  };
  runner_token: {
    token: string;
    prefix: string;
  };
};

export type RunnerHeartbeatResponse = {
  ok: boolean;
  runner_id: string;
  org_id: string;
  project_id: string | null;
  server_time: string;
};

export type RunnerClaimResponse = {
  ok: boolean;
  runner_id: string;
  claimed: Array<Record<string, unknown>>;
};

export type RunnerReportResponse = {
  ok: boolean;
  run_id: string;
  status: 'completed' | 'failed';
};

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

function assertKnownOperation(method: 'POST', path: string): void {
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

  async function postJson<T>(path: string, body: unknown, auth: 'api' | 'runner'): Promise<T> {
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
    return (await res.json()) as T;
  }

  return {
    async register(input) {
      return await postJson<RunnerRegisterResponse>(
        '/api/v3/runners/register',
        {
          name: input.name,
          project_id: input.projectId,
          capabilities: input.capabilities ?? {}
        },
        'api'
      );
    },

    async heartbeat() {
      return await postJson<RunnerHeartbeatResponse>(
        '/api/v3/runners/heartbeat',
        { status: 'active' },
        'runner'
      );
    },

    async claim(input) {
      return await postJson<RunnerClaimResponse>(
        '/api/v3/runners/claim',
        { limit: input?.limit ?? 5 },
        'runner'
      );
    },

    async report(input) {
      return await postJson<RunnerReportResponse>(
        '/api/v3/runners/report',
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
        'runner'
      );
    }
  };
}
