export const runtime = 'nodejs';

import Stripe from 'stripe';
import { createAdminClient } from '@/lib/supabase/admin';
import { resolveRequestContext } from '@/lib/api/requestContext';
import { logEvent } from '@/lib/obs/logger';

function stripeClient(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error('Missing STRIPE_SECRET_KEY');
  return new Stripe(key);
}

async function upsertBilling(options: {
  admin: ReturnType<typeof createAdminClient>;
  orgId: string;
  customerId?: string | null;
  subscriptionId?: string | null;
  status?: string | null;
  currentPeriodEnd?: number | null;
}): Promise<void> {
  await options.admin.from('billing_customers').upsert(
    {
      org_id: options.orgId,
      stripe_customer_id: options.customerId ?? undefined,
      stripe_subscription_id: options.subscriptionId ?? undefined,
      plan: options.status === 'active' ? 'pro' : 'free',
      status: options.status === 'active' ? 'active' : 'inactive',
      current_period_end: options.currentPeriodEnd
        ? new Date(options.currentPeriodEnd * 1000).toISOString()
        : null,
      updated_at: new Date().toISOString()
    },
    { onConflict: 'org_id' }
  );
}

export async function POST(request: Request): Promise<Response> {
  const req = resolveRequestContext(request);
  const startedAt = Date.now();
  logEvent('info', 'stripe_webhook_start', { request_id: req.requestId });

  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret)
    return new Response('Missing STRIPE_WEBHOOK_SECRET', {
      status: 500,
      headers: { 'x-request-id': req.requestId }
    });

  const stripe = stripeClient();
  const sig = request.headers.get('stripe-signature');
  if (!sig)
    return new Response('Missing stripe-signature', {
      status: 400,
      headers: { 'x-request-id': req.requestId }
    });

  const payload = await request.text();
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(payload, sig, webhookSecret);
  } catch (err) {
    return new Response(err instanceof Error ? err.message : 'Invalid signature', {
      status: 400,
      headers: { 'x-request-id': req.requestId }
    });
  }

  const admin = createAdminClient();

  try {
    // Idempotency: store event first; if already processed successfully, short-circuit.
    const receivedAt = new Date().toISOString();
    const insert = await admin.from('billing_events').insert({
      event_id: event.id,
      type: event.type,
      payload: event,
      received_at: receivedAt
    });
    if (insert.error && insert.error.code !== '23505') {
      throw new Error(insert.error.message);
    }
    if (insert.error && insert.error.code === '23505') {
      const { data: existing, error: existingError } = await admin
        .from('billing_events')
        .select('processed_at,processing_error')
        .eq('event_id', event.id)
        .maybeSingle();
      if (existingError) throw new Error(existingError.message);
      if (existing?.processed_at && !existing.processing_error) {
        logEvent('info', 'stripe_webhook_idempotent_skip', {
          request_id: req.requestId,
          event_id: event.id,
          type: event.type
        });
        return new Response('ok', { status: 200, headers: { 'x-request-id': req.requestId } });
      }
    }

    if (event.type === 'checkout.session.completed') {
      const session = event.data.object as Stripe.Checkout.Session;
      const orgId = String(session.metadata?.org_id ?? '');
      if (orgId) {
        const subscriptionId = session.subscription ? String(session.subscription) : null;
        const customerId = session.customer ? String(session.customer) : null;
        let currentPeriodEnd: number | null = null;
        if (subscriptionId) {
          const sub = await stripe.subscriptions.retrieve(subscriptionId);
          currentPeriodEnd = sub.current_period_end ?? null;
        }
        await upsertBilling({
          admin,
          orgId,
          customerId,
          subscriptionId,
          status: 'active',
          currentPeriodEnd
        });
      }
    }

    if (
      event.type === 'customer.subscription.updated' ||
      event.type === 'customer.subscription.deleted'
    ) {
      const sub = event.data.object as Stripe.Subscription;
      const customerId = sub.customer ? String(sub.customer) : null;
      const subscriptionId = sub.id;
      const status = sub.status ?? 'inactive';
      const currentPeriodEnd = sub.current_period_end ?? null;

      // Resolve org_id from Stripe customer metadata (set at checkout).
      if (customerId) {
        const customer = await stripe.customers.retrieve(customerId);
        const orgId =
          typeof customer !== 'string'
            ? String((customer as Stripe.Customer).metadata?.org_id ?? '')
            : '';
        if (orgId) {
          await upsertBilling({
            admin,
            orgId,
            customerId,
            subscriptionId,
            status,
            currentPeriodEnd
          });
        }
      }
    }

    await admin
      .from('billing_events')
      .update({ processed_at: new Date().toISOString(), processing_error: null })
      .eq('event_id', event.id);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Webhook processing failed';
    try {
      await admin
        .from('billing_events')
        .update({ processing_error: message })
        .eq('event_id', event.id);
    } catch {
      // Best-effort; webhook will be retried by Stripe.
    }

    logEvent('error', 'stripe_webhook_error', {
      request_id: req.requestId,
      event_id: event.id,
      type: event.type,
      error: message
    });

    // Return 500 so Stripe retries (idempotent via billing_events).
    return new Response('error', { status: 500, headers: { 'x-request-id': req.requestId } });
  }

  logEvent('info', 'stripe_webhook_end', {
    request_id: req.requestId,
    event_id: event.id,
    type: event.type,
    elapsed_ms: Date.now() - startedAt
  });

  return new Response('ok', { status: 200, headers: { 'x-request-id': req.requestId } });
}
