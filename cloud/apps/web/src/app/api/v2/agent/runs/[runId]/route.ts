export const runtime = 'nodejs';

import { getAgentRun } from '@/lib/api/handlers/agentRuns';

export async function GET(
  request: Request,
  context: { params: Promise<{ runId: string }> }
): Promise<Response> {
  return await getAgentRun(request, context, { apiVersion: 'v2' });
}
