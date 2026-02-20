export const runtime = 'nodejs';

import { publishPlugin } from '@/lib/api/handlers/plugins';

export async function POST(request: Request): Promise<Response> {
  return await publishPlugin(request, { apiVersion: 'v3' });
}
