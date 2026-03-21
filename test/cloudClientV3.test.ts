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

describe('cloud client v3 support', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('routes agent run creation to v3 when requested', async () => {
    const projectId = '33333333-3333-4333-8333-333333333333';
    const runId = '22222222-2222-4222-8222-222222222222';
    const now = '2026-02-17T00:00:00.000Z';
    const fetchMock = vi.fn(() =>
      jsonResponse(
        {
          run: {
            id: runId,
            project_id: projectId,
            requirement: 'Create resilient autonomous execution',
            status: 'queued',
            model_provider: 'openai',
            model_name: 'gpt-4o-mini',
            model_preference: 'balanced',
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
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const client = createCloudClient({
      baseUrl: 'https://cloud.example.com/',
      apiKey: 'k_test'
    });
    const result = await client.createAgentRun({
      projectId,
      requirement: 'Create resilient autonomous execution',
      apiVersion: 'v3'
    });

    expect(result.run.id).toBe(runId);
    const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain('/api/v3/agent/runs');
  });

  it('ingests usage events via v3 with idempotency key', async () => {
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      const body = parseJsonBody(init);
      expect(body.idempotency_key).toBe('evt-123');
      return jsonResponse(
        {
          ok: true,
          id: 55,
          occurred_at: '2026-02-17T00:00:00.000Z',
          billing_increments: [
            {
              metric: 'requests',
              quantity: 1,
              unitCostMicros: 0,
              estimatedAmountCents: 0
            }
          ],
          idempotent: false
        },
        201
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const client = createCloudClient({
      baseUrl: 'https://cloud.example.com/',
      apiKey: 'k_test'
    });
    const result = await client.ingestUsageEvent(
      {
        endpoint: 'v3.test.endpoint',
        idempotencyKey: 'evt-123',
        requestCount: 1
      },
      { apiVersion: 'v3' }
    );

    expect(result.ok).toBe(true);
    const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain('/api/v3/usage/events');
  });

  it('fetches v3 entitlements and recommendations', async () => {
    const fetchMock = vi.fn((url: string) => {
      if (url.includes('/api/v3/billing/entitlements')) {
        return jsonResponse({
          org_id: '11111111-1111-4111-8111-111111111111',
          plan: 'pro',
          plan_status: 'active',
          month_bucket: '2026-02-01',
          entitlements: {
            plan: 'pro',
            planStatus: 'active',
            limits: {
              projects: 50,
              bundleRetentionDays: 120,
              bundleRetentionMaxVersions: 200,
              bundleMaxBytes: 50_000_000,
              metricsRetentionDays: 120,
              metricsMaxBytes: 20_000_000,
              apiRpm: 600,
              apiMonthlyRequests: 200_000,
              agentRunsMonthly: 500,
              tokenInputMonthly: 5_000_000,
              tokenOutputMonthly: 5_000_000,
              pluginPublishMonthly: 200
            },
            features: {
              automations: true,
              privatePlugins: true,
              enterpriseSso: false,
              auditExport: false,
              publicPlugins: true,
              agentRuns: true,
              recommendations: true
            }
          }
        });
      }
      return jsonResponse({
        generated_at: '2026-02-17T00:00:00.000Z',
        month_bucket: '2026-02-01',
        recommendations: [
          {
            id: 'publish_first_plugin',
            priority: 'medium',
            title: 'Publish your first plugin',
            description: 'Improve reuse',
            action: { type: 'install_plugin', path: '/dashboard/plugins' },
            evidence: {}
          }
        ]
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const client = createCloudClient({
      baseUrl: 'https://cloud.example.com/',
      apiKey: 'k_test'
    });
    const [entitlements, recommendations] = await Promise.all([
      client.getEntitlements(),
      client.listRecommendations({ limit: 3 })
    ]);

    expect(entitlements.plan).toBe('pro');
    expect(recommendations).toHaveLength(1);
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).includes('/api/v3/recommendations'))
    ).toBe(true);
  });

  it('publishes plugin through v3 endpoint when requested', async () => {
    const pluginId = '55555555-5555-4555-8555-555555555555';
    const fetchMock = vi.fn(() =>
      jsonResponse(
        {
          plugin: {
            id: pluginId,
            org_id: '11111111-1111-4111-8111-111111111111',
            name: 'cad-plugin',
            version: '1.0.0',
            visibility: 'public',
            description: '',
            manifest: {},
            status: 'active',
            artifact_path: null,
            artifact_sha256: null,
            artifact_size_bytes: null,
            entrypoint: null,
            capabilities: {},
            created_at: '2026-02-17T00:00:00.000Z',
            updated_at: '2026-02-17T00:00:00.000Z'
          }
        },
        201
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const client = createCloudClient({
      baseUrl: 'https://cloud.example.com/',
      apiKey: 'k_test'
    });
    const plugin = await client.publishPlugin({
      name: 'cad-plugin',
      version: '1.0.0',
      visibility: 'public',
      apiVersion: 'v3'
    });

    expect(plugin.id).toBe(pluginId);
    const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain('/api/v3/plugins/publish');
  });

  it('downloads plugin artifacts via v3 and parses metadata headers', async () => {
    const artifactBytes = new Uint8Array([1, 2, 3]);
    const fetchMock = vi.fn(() => {
      const headers = new Headers();
      headers.set('content-type', 'application/octet-stream');
      headers.set('x-contextos-plugin-version', '1.2.3');
      headers.set('x-contextos-plugin-entrypoint', 'plugin.mjs');
      headers.set('x-contextos-artifact-sha256', 'abc');
      headers.set('x-contextos-artifact-size', String(artifactBytes.byteLength));
      return new Response(artifactBytes, { status: 200, headers });
    });
    vi.stubGlobal('fetch', fetchMock);

    const client = createCloudClient({
      baseUrl: 'https://cloud.example.com/',
      apiKey: 'k_test'
    });
    const pluginId = '33333333-3333-4333-8333-333333333333';
    const result = await client.downloadPluginArtifact(pluginId);

    expect(result.bytes.byteLength).toBe(3);
    expect(result.version).toBe('1.2.3');
    expect(result.entrypoint).toBe('plugin.mjs');
    expect(result.artifact_sha256).toBe('abc');

    const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain(`/api/v3/plugins/${pluginId}/artifact`);
  });
});
