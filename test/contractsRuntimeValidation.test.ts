import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCloudClient } from '../src/cloud/cloudClient.js';
import { createRunnerClient } from '../src/runner/runnerClient.js';

function jsonResponse(body: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
    ...init
  });
}

describe('contracts runtime validation (clients)', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('cloudClient validates v3 entitlements responses', async () => {
    const valid = {
      org_id: '11111111-1111-4111-8111-111111111111',
      plan: 'free',
      plan_status: 'active',
      month_bucket: '2026-03-01',
      entitlements: {
        plan: 'free',
        planStatus: 'active',
        limits: {
          projects: 1,
          bundleRetentionDays: 30,
          bundleRetentionMaxVersions: 10,
          bundleMaxBytes: 5_000_000,
          metricsRetentionDays: 30,
          metricsMaxBytes: 2_000_000,
          apiRpm: 60,
          apiMonthlyRequests: 10_000,
          agentRunsMonthly: 10,
          tokenInputMonthly: 0,
          tokenOutputMonthly: 0,
          pluginPublishMonthly: 0
        },
        features: {
          automations: false,
          privatePlugins: false,
          enterpriseSso: false,
          auditExport: false,
          publicPlugins: false,
          agentRuns: false,
          recommendations: false
        }
      }
    };

    const invalid = structuredClone(valid) as any;
    delete invalid.entitlements.limits.apiRpm;

    const fetchMock = vi.fn(async (input: any) => {
      const url = String(input);
      if (url.includes('/api/v3/billing/entitlements')) return jsonResponse(valid);
      throw new Error(`Unexpected fetch: ${url}`);
    });
    globalThis.fetch = fetchMock as any;

    const client = createCloudClient({
      baseUrl: 'https://cloud.example',
      apiKey: 'ctxos_test_key'
    });
    const snapshot = await client.getEntitlements();
    expect(snapshot.org_id).toBe(valid.org_id);

    fetchMock.mockImplementationOnce(async (input: any) => {
      const url = String(input);
      if (url.includes('/api/v3/billing/entitlements')) return jsonResponse(invalid);
      throw new Error(`Unexpected fetch: ${url}`);
    });

    await expect(client.getEntitlements()).rejects.toThrow(/Schema validation failed/i);
  });

  it('cloudClient validates v3 agent run list responses', async () => {
    const fetchMock = vi.fn(async (input: any) => {
      const url = String(input);
      if (url.includes('/api/v3/agent/runs')) {
        return jsonResponse({
          runs: [
            {
              id: '22222222-2222-4222-8222-222222222222',
              project_id: '33333333-3333-4333-8333-333333333333',
              requirement: 'Implement shared contracts and client validation.',
              status: 'awaiting_runner',
              model_provider: 'openai',
              model_name: 'gpt-4o-mini',
              model_preference: 'balanced',
              created_at: '2026-03-01T00:00:00.000Z',
              updated_at: '2026-03-01T00:00:00.000Z',
              started_at: null,
              completed_at: null,
              error: null
            }
          ]
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    globalThis.fetch = fetchMock as any;

    const client = createCloudClient({
      baseUrl: 'https://cloud.example',
      apiKey: 'ctxos_test_key'
    });
    const runs = await client.listAgentRuns({ apiVersion: 'v3', limit: 1 });
    expect(runs).toHaveLength(1);
    expect(runs[0]?.status).toBe('awaiting_runner');

    fetchMock.mockImplementationOnce(async (input: any) => {
      const url = String(input);
      if (url.includes('/api/v3/agent/runs')) {
        return jsonResponse({ runs: [{ id: 'not-a-uuid' }] });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    await expect(client.listAgentRuns({ apiVersion: 'v3', limit: 1 })).rejects.toThrow(
      /Schema validation failed/i
    );
  });

  it('runnerClient validates v3 runner registration responses', async () => {
    const fetchMock = vi.fn(async (input: any) => {
      const url = String(input);
      if (url.includes('/api/v3/runners/register')) {
        return jsonResponse({
          runner: {
            id: '44444444-4444-4444-8444-444444444444',
            org_id: '11111111-1111-4111-8111-111111111111',
            project_id: '33333333-3333-4333-8333-333333333333',
            name: 'runner-test',
            status: 'active',
            capabilities: {},
            last_heartbeat_at: '2026-03-01T00:00:00.000Z',
            created_at: '2026-03-01T00:00:00.000Z',
            updated_at: '2026-03-01T00:00:00.000Z'
          },
          runner_token: {
            token: 'ctxos_rnr_testtoken_12345678901234567890',
            prefix: 'ctxos_rnr_'
          }
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    globalThis.fetch = fetchMock as any;

    const client = createRunnerClient({
      baseUrl: 'https://cloud.example',
      apiKey: 'ctxos_test_key'
    });

    const registered = await client.register({
      name: 'runner-test',
      projectId: '33333333-3333-4333-8333-333333333333',
      capabilities: {}
    });
    expect(registered.runner.id).toBe('44444444-4444-4444-8444-444444444444');

    fetchMock.mockImplementationOnce(async (input: any) => {
      const url = String(input);
      if (url.includes('/api/v3/runners/register')) {
        return jsonResponse({
          runner: registered.runner,
          runner_token: { prefix: 'ctxos_rnr_' }
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    await expect(
      client.register({
        name: 'runner-test',
        projectId: '33333333-3333-4333-8333-333333333333',
        capabilities: {}
      })
    ).rejects.toThrow(/Schema validation failed/i);
  });
});
