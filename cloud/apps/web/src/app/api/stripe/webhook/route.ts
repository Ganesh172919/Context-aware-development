export const runtime = 'nodejs';

import Stripe from 'stripe';
import { createAdminClient } from '@/lib/supabase/admin';
import { resolveRequestContext } from '@/lib/api/requestContext';
import { getEnvConfig } from '@/lib/config/env';
import { logEvent } from '@/lib/obs/logger';
import { processStripeWebhookEvent } from '@/lib/domain/billing/stripeWebhookProcessor';

function stripeClient(secretKey: string): Stripe {
  return new Stripe(secretKey);
}

export async function POST(request: Request): Promise<Response> {
  const req = resolveRequestContext(request);
  const startedAt = Date.now();
  logEvent('info', 'stripe_webhook_start', { request_id: req.requestId });

  const webhookSecret = getEnvConfig().STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret) {
    return new Response('Missing STRIPE_WEBHOOK_SECRET', {
      status: 500,
      headers: { 'x-request-id': req.requestId }
    });
  }

  const secretKey = getEnvConfig().STRIPE_SECRET_KEY;
  if (!secretKey) {
    return new Response('Missing STRIPE_SECRET_KEY', {
      status: 500,
      headers: { 'x-request-id': req.requestId }
    });
  }

  const sig = request.headers.get('stripe-signature');
  if (!sig) {
    return new Response('Missing stripe-signature', {
      status: 400,
      headers: { 'x-request-id': req.requestId }
    });
  }

  const payload = await request.text();
  const stripe = stripeClient(secretKey);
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
    const outcome = await processStripeWebhookEvent({
      admin,
      stripe,
      config: getEnvConfig(),
      event,
      nowIso: new Date().toISOString()
    });

    if (outcome.idempotent) {
      logEvent('info', 'stripe_webhook_idempotent_skip', {
        request_id: req.requestId,
        event_id: event.id,
        type: event.type
      });
      return new Response('ok', { status: 200, headers: { 'x-request-id': req.requestId } });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Webhook processing failed';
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
    elapsed_ms: Date.now() - startedAt
  });

  return new Response('ok', { status: 200, headers: { 'x-request-id': req.requestId } });
}

