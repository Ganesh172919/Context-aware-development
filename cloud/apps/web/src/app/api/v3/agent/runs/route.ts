export const runtime = 'nodejs';

import { createAgentRun, listAgentRuns } from '@/lib/api/handlers/agentRuns';

export async function GET(request: Request): Promise<Response> {
  return await listAgentRuns(request, { apiVersion: 'v3' });
}

export async function POST(request: Request): Promise<Response> {
  return await createAgentRun(request, { apiVersion: 'v3' });
}
