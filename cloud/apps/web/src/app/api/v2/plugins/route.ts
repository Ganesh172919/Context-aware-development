export const runtime = 'nodejs';

import { listPlugins, publishPlugin } from '@/lib/api/handlers/plugins';

export async function GET(request: Request): Promise<Response> {
  return await listPlugins(request, { apiVersion: 'v2' });
}

export async function POST(request: Request): Promise<Response> {
  return await publishPlugin(request, { apiVersion: 'v2' });
}
