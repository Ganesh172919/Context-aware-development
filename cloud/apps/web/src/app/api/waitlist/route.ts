export const runtime = 'nodejs';

import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';

const BodySchema = z.object({ email: z.string().email().max(320) }).strict();

export async function POST(request: Request): Promise<Response> {
  const body = await request.json().catch(() => null);
  const parsed = BodySchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ ok: false, error: 'Invalid email' }, { status: 400 });
  }

  const admin = createAdminClient();
  const { error } = await admin.from('waitlist_signups').insert({
    email: parsed.data.email.toLowerCase()
  });
  if (error) {
    const isUnique = error.code === '23505';
    if (isUnique) return Response.json({ ok: true });
    return Response.json({ ok: false, error: error.message }, { status: 500 });
  }

  return Response.json({ ok: true });
}
