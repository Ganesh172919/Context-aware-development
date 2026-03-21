import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCloudClient } from '../src/cloud/cloudClient.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

function parseJsonBody(init?: RequestInit): Record<string, unknown> {
  const body = init?.body;
  if (typeof body !== 'string') {
    throw new Error(`Expected request body to be a JSON string, got ${typeof body}`);
  }
  const parsed: unknown = JSON.parse(body);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Expected request body JSON to be an object');
  }
  return parsed as Record<string, unknown>;
}

describe('cloud client v2', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('lists agent runs with query params and auth header', async () => {
    const projectId = '11111111-1111-4111-8111-111111111111';
    const now = '2026-02-17T00:00:00.000Z';
    const fetchMock = vi.fn(() =>
      jsonResponse({
        runs: [
          {
            id: '22222222-2222-4222-8222-222222222222',
            project_id: projectId,
            requirement: 'Test agent run',
            status: 'queued',
            model_provider: 'openai',
            model_name: 'gpt-4o-mini',
            model_preference: 'balanced',
            created_at: now,
            updated_at: now,
            started_at: null,
            completed_at: null,
            error: null
          }
        ]
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const client = createCloudClient({
      baseUrl: 'https://cloud.example.com/',
      apiKey: 'k_test'
    });
    const runs = await client.listAgentRuns({
      projectId,
      status: 'queued',
      limit: 10
    });

    expect(runs).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain('/api/v2/agent/runs');
    expect(url).toContain(`project_id=${projectId}`);
    expect(url).toContain('status=queued');
    expect(url).toContain('limit=10');
    expect(init.method).toBe('GET');
    expect(init.headers).toMatchObject({ authorization: 'Bearer k_test' });
  });

  it('creates agent run with v2 request shape', async () => {
    const projectId = '33333333-3333-4333-8333-333333333333';
    const runId = '22222222-2222-4222-8222-222222222222';
    const now = '2026-02-17T00:00:00.000Z';
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      const body = parseJsonBody(init);
      expect(body).toMatchObject({
        project_id: projectId,
        requirement: 'Implement task decomposition',
        model_preference: 'quality'
      });
      return jsonResponse(
        {
          run: {
            id: runId,
            project_id: body.project_id,
            requirement: 'Implement task decomposition',
            status: 'queued',
            model_provider: 'openai',
            model_name: 'gpt-4o-mini',
            model_preference: 'quality',
            created_at: now,
            updated_at: now,
            started_at: null,
            completed_at: null,
            error: null,
            plan_summary: {
              family: 'general',
              risk_profile: 'low',
              task_count: 0
            }
          },
          tasks: []
        },
        201
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const client = createCloudClient({
      baseUrl: 'https://cloud.example.com/',
      apiKey: 'k_test'
    });
    const result = await client.createAgentRun({
      projectId,
      requirement: 'Implement task decomposition',
      modelPreference: 'quality'
    });

    expect(result.run.id).toBe(runId);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain('/api/v2/agent/runs');
    expect(init.method).toBe('POST');
  });

  it('installs plugin at scoped v2 path', async () => {
    const fetchMock = vi.fn(() =>
      jsonResponse({ ok: true, install_id: 42, installed_at: '2026-02-17T12:00:00.000Z' })
    );
    vi.stubGlobal('fetch', fetchMock);

    const client = createCloudClient({
      baseUrl: 'https://cloud.example.com/',
      apiKey: 'k_test'
    });
    const result = await client.installPlugin({
      pluginId: 'pl_abc',
      projectId: '33333333-3333-4333-8333-333333333333'
    });

    expect(result.ok).toBe(true);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain('/api/v2/plugins/pl_abc/install');
    expect(init.method).toBe('POST');
    expect(parseJsonBody(init)).toEqual({
      project_id: '33333333-3333-4333-8333-333333333333'
    });
  });
});
