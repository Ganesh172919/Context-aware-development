export const runtime = 'nodejs';

import Stripe from 'stripe';
import { z } from 'zod';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getEnvConfig } from '@/lib/config/env';
import { ensurePersonalOrg } from '@/lib/workspace/ensurePersonalOrg';
import { resolveCheckoutPriceId } from '@/lib/domain/billing/stripePlan';

function stripeClient(): Stripe {
  const key = getEnvConfig().STRIPE_SECRET_KEY;
  if (!key) throw new Error('Missing STRIPE_SECRET_KEY');
  return new Stripe(key);
}

const BodySchema = z
  .object({
    plan: z.enum(['pro', 'team']).optional(),
    interval: z.enum(['monthly', 'annual']).optional()
  })
  .strict();

export async function POST(request: Request): Promise<Response> {
  try {
    const config = getEnvConfig();
    const body = await request.json().catch(() => ({}));
    const parsed = BodySchema.safeParse(body);
    const plan = parsed.success ? parsed.data.plan ?? 'pro' : 'pro';
    const interval = parsed.success ? parsed.data.interval ?? 'monthly' : 'monthly';

    const resolved = resolveCheckoutPriceId({
      config,
      plan,
      interval
    });

    const supabase = await createSupabaseServerClient();
    const {
      data: { user }
    } = await supabase.auth.getUser();
    if (!user) return Response.json({ ok: false, error: 'Unauthorized' }, { status: 401 });

    const org = await ensurePersonalOrg({ supabase, userId: user.id });
    const admin = createAdminClient();

    const { data: billing } = await admin
      .from('billing_customers')
      .select('stripe_customer_id')
      .eq('org_id', org.id)
      .maybeSingle();

    const stripe = stripeClient();
    const customerId =
      billing?.stripe_customer_id ??
      (
        await stripe.customers.create({
          email: user.email ?? undefined,
          metadata: { org_id: org.id }
        })
      ).id;

    await admin.from('billing_customers').upsert(
      {
        org_id: org.id,
        stripe_customer_id: customerId,
        updated_at: new Date().toISOString()
      },
      { onConflict: 'org_id' }
    );

    const origin = new URL(request.url).origin;
    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      customer: customerId,
      line_items: [{ price: resolved.priceId, quantity: 1 }],
      allow_promotion_codes: true,
      success_url: `${origin}/dashboard/billing?success=1`,
      cancel_url: `${origin}/dashboard/billing?canceled=1`,
      metadata: { org_id: org.id, plan: resolved.plan, interval: resolved.interval },
      client_reference_id: org.id,
      subscription_data: {
        metadata: { org_id: org.id, plan: resolved.plan, interval: resolved.interval }
      }
    });

    if (!session.url) throw new Error('Stripe session missing url');
    return Response.json({ ok: true, url: session.url });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return Response.json({ ok: false, error: message }, { status: 500 });
  }
}
