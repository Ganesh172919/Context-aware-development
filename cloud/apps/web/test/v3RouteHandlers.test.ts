import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  listAgentRuns: vi.fn(async () => Response.json({ ok: true })),
  createAgentRun: vi.fn(async () => Response.json({ ok: true })),
  getAgentRun: vi.fn(async () => Response.json({ ok: true })),
  listUsageEvents: vi.fn(async () => Response.json({ ok: true })),
  ingestUsageEvent: vi.fn(async () => Response.json({ ok: true })),
  publishPlugin: vi.fn(async () => Response.json({ ok: true }))
}));

vi.mock('@/lib/api/handlers/agentRuns', () => ({
  listAgentRuns: mocks.listAgentRuns,
  createAgentRun: mocks.createAgentRun,
  getAgentRun: mocks.getAgentRun
}));

vi.mock('@/lib/api/handlers/usageEvents', () => ({
  listUsageEvents: mocks.listUsageEvents,
  ingestUsageEvent: mocks.ingestUsageEvent
}));

vi.mock('@/lib/api/handlers/plugins', () => ({
  publishPlugin: mocks.publishPlugin
}));

import { GET as getAgentRunsV3, POST as postAgentRunsV3 } from '../src/app/api/v3/agent/runs/route';
import { GET as getAgentRunV3 } from '../src/app/api/v3/agent/runs/[runId]/route';
import {
  GET as getUsageEventsV3,
  POST as postUsageEventsV3
} from '../src/app/api/v3/usage/events/route';
import { POST as postPluginPublishV3 } from '../src/app/api/v3/plugins/publish/route';

describe('v3 route handlers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('routes v3 agent run list/create through v3 handler options', async () => {
    const request = new Request('http://localhost/api/v3/agent/runs');

    await getAgentRunsV3(request);
    await postAgentRunsV3(request);

    expect(mocks.listAgentRuns).toHaveBeenCalledWith(request, { apiVersion: 'v3' });
    expect(mocks.createAgentRun).toHaveBeenCalledWith(request, { apiVersion: 'v3' });
  });

  it('routes v3 agent run get through v3 handler options', async () => {
    const request = new Request('http://localhost/api/v3/agent/runs/123');
    const context = { params: Promise.resolve({ runId: '123' }) };

    await getAgentRunV3(request, context);

    expect(mocks.getAgentRun).toHaveBeenCalledWith(request, context, { apiVersion: 'v3' });
  });

  it('routes v3 usage events through v3 handler options', async () => {
    const request = new Request('http://localhost/api/v3/usage/events');

    await getUsageEventsV3(request);
    await postUsageEventsV3(request);

    expect(mocks.listUsageEvents).toHaveBeenCalledWith(request, { apiVersion: 'v3' });
    expect(mocks.ingestUsageEvent).toHaveBeenCalledWith(request, { apiVersion: 'v3' });
  });

  it('routes v3 plugin publish through v3 handler options', async () => {
    const request = new Request('http://localhost/api/v3/plugins/publish');

    await postPluginPublishV3(request);

    expect(mocks.publishPlugin).toHaveBeenCalledWith(request, { apiVersion: 'v3' });
  });
});
