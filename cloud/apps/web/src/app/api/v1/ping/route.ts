export const runtime = 'nodejs';

import { handleApiV1 } from '@/lib/api/v1Handler';

export async function GET(request: Request): Promise<Response> {
  return await handleApiV1(
    request,
    { endpoint: 'v1.ping', auth: false, meter: false, rateLimit: false, monthlyLimit: false },
    async () => Response.json({ ok: true })
  );
}
