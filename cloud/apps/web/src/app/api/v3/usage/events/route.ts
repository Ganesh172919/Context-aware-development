export const runtime = 'nodejs';

import { ingestUsageEvent, listUsageEvents } from '@/lib/api/handlers/usageEvents';

export async function GET(request: Request): Promise<Response> {
  return await listUsageEvents(request, { apiVersion: 'v3' });
}

export async function POST(request: Request): Promise<Response> {
  return await ingestUsageEvent(request, { apiVersion: 'v3' });
}
