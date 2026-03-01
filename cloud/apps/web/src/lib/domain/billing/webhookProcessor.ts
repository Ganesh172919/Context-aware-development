/**
 * Legacy Stripe webhook processor (kept for compatibility).
 *
 * Canonical processing lives in `stripeWebhookProcessor.ts` and uses the single
 * idempotency table `billing_events`.
 */

import Stripe from 'stripe';
import type { SupabaseClient } from '@supabase/supabase-js';
import { logEvent } from '@/lib/obs/logger';
import { getEnvConfig, type EnvConfig } from '@/lib/config/env';
import { processStripeWebhookEvent } from './stripeWebhookProcessor';

export type StripeWebhookEventType =
  | 'checkout.session.completed'
  | 'customer.subscription.updated'
  | 'customer.subscription.deleted'
  | 'invoice.payment_failed'
  | 'invoice.payment_succeeded';

export interface StripeWebhookPayload {
  id: string;
  type: StripeWebhookEventType;
  data: {
    object: Record<string, unknown>;
  };
}

export interface WebhookProcessResult {
  processed: boolean;
  eventId: string;
  eventType: string;
  idempotent: boolean;
  details?: Record<string, unknown>;
}

function tryLoadStripe(): { stripe?: Stripe; config?: EnvConfig } {
  try {
    const config = getEnvConfig();
    if (!config.STRIPE_SECRET_KEY) return { config };
    return { config, stripe: new Stripe(config.STRIPE_SECRET_KEY) };
  } catch {
    return {};
  }
}

export async function processStripeWebhook(
  admin: SupabaseClient,
  event: StripeWebhookPayload
): Promise<WebhookProcessResult> {
  const loaded = tryLoadStripe();

  const outcome = await processStripeWebhookEvent({
    admin,
    stripe: loaded.stripe,
    config: loaded.config,
    // We only rely on id/type/data.object in the processor.
    event: event as unknown as Stripe.Event
  });

  if (outcome.idempotent) {
    logEvent('info', 'stripe_webhook_idempotent', { event_id: event.id, type: event.type });
  }

  return {
    processed: outcome.processed,
    eventId: event.id,
    eventType: event.type,
    idempotent: outcome.idempotent,
    details: {
      updated_org_ids: outcome.updated_org_ids
    }
  };
}

