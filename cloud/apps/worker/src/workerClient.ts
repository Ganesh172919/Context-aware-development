export type WorkerJobKind =
  | 'agent.run.execute'
  | 'workflow.dispatch'
  | 'abuse.scan'
  | 'usage.overage_alerts'
  | 'billing.dunning_scan'
  | 'billing.stripe_usage_report'
  | 'maintenance.retention_prune';

function joinUrl(baseUrl: string, path: string): string {
  const base = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;
  const clean = path.startsWith('/') ? path : `/${path}`;
  return `${base}${clean}`;
}

async function postJson(options: {
  url: string;
  token: string;
  body: Record<string, unknown>;
  timeoutMs: number;
}): Promise<{ ok: boolean; status: number; json: unknown; elapsedMs: number }> {
  const controller = new AbortController();
  const startedAt = Date.now();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs);
  try {
    const res = await fetch(options.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${options.token}`
      },
      body: JSON.stringify(options.body),
      signal: controller.signal
    });
    const json = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, json, elapsedMs: Date.now() - startedAt };
  } finally {
    clearTimeout(timeout);
  }
}

export function createInternalWorkerClient(options: {
  webUrl: string;
  token: string;
  timeoutMs?: number;
}): {
  schedulerTick(input?: {
    includeAgentBackfill?: boolean;
    limitAgentBackfill?: number;
    includeWorkflows?: boolean;
    limitWorkflowDispatch?: number;
  }): Promise<{ ok: boolean; status: number; json: unknown; elapsedMs: number }>;
  workerTick(input: { workerId: string; limit: number; kinds?: WorkerJobKind[] }): Promise<{
    ok: boolean;
    status: number;
    json: unknown;
    elapsedMs: number;
  }>;
} {
  const timeoutMs = Math.max(1000, Math.floor(options.timeoutMs ?? 15_000));
  const schedulerUrl = joinUrl(options.webUrl, '/api/internal/jobs/scheduler');
  const workerUrl = joinUrl(options.webUrl, '/api/internal/jobs/worker');

  return {
    async schedulerTick(input) {
      return await postJson({
        url: schedulerUrl,
        token: options.token,
        timeoutMs,
        body: {
          include_agent_backfill: input?.includeAgentBackfill ?? true,
          limit_agent_backfill: input?.limitAgentBackfill ?? 500,
          include_workflows: input?.includeWorkflows ?? true,
          limit_workflow_dispatch: input?.limitWorkflowDispatch ?? 500
        }
      });
    },

    async workerTick(input) {
      return await postJson({
        url: workerUrl,
        token: options.token,
        timeoutMs,
        body: {
          worker_id: input.workerId,
          limit: input.limit,
          ...(input.kinds ? { kinds: input.kinds } : {})
        }
      });
    }
  };
}

