import { describe, expect, it, vi } from 'vitest';
import { createInternalWorkerClient } from '../src/workerClient.js';

describe('createInternalWorkerClient', () => {
  it('posts scheduler and worker JSON bodies with bearer token', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string> | undefined;
      expect(headers?.authorization).toBe('Bearer token1234567890');
      expect(headers?.['content-type']).toBe('application/json');
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    });
    vi.stubGlobal('fetch', fetchMock as unknown as typeof fetch);

    const client = createInternalWorkerClient({ webUrl: 'http://localhost:3000', token: 'token1234567890' });
    await client.schedulerTick({ includeAgentBackfill: false, includeWorkflows: true, limitWorkflowDispatch: 2 });
    await client.workerTick({ workerId: 'w1', limit: 5 });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [schedulerUrl, schedulerInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(schedulerUrl).toBe('http://localhost:3000/api/internal/jobs/scheduler');
    expect(typeof schedulerInit.body).toBe('string');

    const [workerUrl, workerInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(workerUrl).toBe('http://localhost:3000/api/internal/jobs/worker');
    expect(typeof workerInit.body).toBe('string');
  });
});

