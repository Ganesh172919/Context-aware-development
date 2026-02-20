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
    const fetchMock = vi.fn(() =>
      jsonResponse({
        run: { id: 'run_v3', project_id: 'proj_1', status: 'queued' },
        tasks: []
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const client = createCloudClient({
      baseUrl: 'https://cloud.example.com/',
      apiKey: 'k_test'
    });
    const result = await client.createAgentRun({
      projectId: '22222222-2222-2222-2222-222222222222',
      requirement: 'Create resilient autonomous execution',
      apiVersion: 'v3'
    });

    expect(result.run.id).toBe('run_v3');
    const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain('/api/v3/agent/runs');
  });

  it('ingests usage events via v3 with idempotency key', async () => {
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      const body = parseJsonBody(init);
      expect(body.idempotency_key).toBe('evt-123');
      return jsonResponse({
        ok: true,
        id: 55,
        occurred_at: '2026-02-17T00:00:00.000Z',
        billing_increments: { api_requests: { quantity: 1 } },
        idempotent: false
      });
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
          org_id: '00000000-0000-0000-0000-000000000001',
          plan: 'pro',
          plan_status: 'active',
          month_bucket: '2026-02-01',
          entitlements: { limits: { apiMonthlyRequests: 200000 } }
        });
      }
      return jsonResponse({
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
    const fetchMock = vi.fn(() =>
      jsonResponse({
        plugin: {
          id: 'plug_1',
          org_id: 'org_1',
          name: 'cad-plugin',
          version: '1.0.0',
          visibility: 'public',
          description: '',
          manifest: {},
          status: 'active',
          created_at: '2026-02-17T00:00:00.000Z',
          updated_at: '2026-02-17T00:00:00.000Z'
        }
      })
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

    expect(plugin.id).toBe('plug_1');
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
    const result = await client.downloadPluginArtifact('33333333-3333-3333-3333-333333333333');

    expect(result.bytes.byteLength).toBe(3);
    expect(result.version).toBe('1.2.3');
    expect(result.entrypoint).toBe('plugin.mjs');
    expect(result.artifact_sha256).toBe('abc');

    const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain('/api/v3/plugins/33333333-3333-3333-3333-333333333333/artifact');
  });
});
