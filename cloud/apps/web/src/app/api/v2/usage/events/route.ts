export const runtime = 'nodejs';

import { ingestUsageEvent, listUsageEvents } from '@/lib/api/handlers/usageEvents';

export async function GET(request: Request): Promise<Response> {
  return await listUsageEvents(request, { apiVersion: 'v2' });
}

export async function POST(request: Request): Promise<Response> {
  return await ingestUsageEvent(request, { apiVersion: 'v2' });
}
