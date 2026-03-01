import type { SupabaseClient } from '@supabase/supabase-js';
import type Stripe from 'stripe';
import { logEvent } from '@/lib/obs/logger';
import { invalidateEntitlementsCache } from '@/lib/domain/billing/entitlementsCache';
import {
  mapStripeSubscriptionStatus,
  resolvePlanFromStripe,
  type BillingCustomerStatus
} from '@/lib/domain/billing/stripePlan';
import type { EnvConfig } from '@/lib/config/env';

export type StripeWebhookProcessOutcome = {
  processed: boolean;
  idempotent: boolean;
  updated_org_ids: string[];
};

function unixSecondsToIso(value: unknown): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  return new Date(value * 1000).toISOString();
}

function priceIdsFromSubscription(subscription: Stripe.Subscription): string[] {
  const ids: string[] = [];
  for (const item of subscription.items?.data ?? []) {
    const price = item.price;
    if (typeof price === 'string') ids.push(price);
    else if (price && typeof price === 'object' && typeof (price as Stripe.Price).id === 'string')
      ids.push((price as Stripe.Price).id);
  }
  return ids;
}

async function upsertBilling(options: {
  admin: SupabaseClient;
  orgId: string;
  customerId?: string | null;
  subscriptionId?: string | null;
  plan: 'free' | 'pro' | 'team' | 'enterprise';
  status: BillingCustomerStatus;
  currentPeriodEndIso?: string | null;
}): Promise<void> {
  const nowIso = new Date().toISOString();
  await options.admin.from('billing_customers').upsert(
    {
      org_id: options.orgId,
      stripe_customer_id: options.customerId ?? undefined,
      stripe_subscription_id: options.subscriptionId ?? undefined,
      plan: options.plan,
      status: options.status,
      current_period_end: options.currentPeriodEndIso ?? null,
      updated_at: nowIso
    },
    { onConflict: 'org_id' }
  );
}

function orgIdFromMetadata(metadata: unknown): string {
  const orgId = String((metadata as any)?.org_id ?? '').trim();
  return orgId;
}

export async function processStripeWebhookEvent(options: {
  admin: SupabaseClient;
  event: Stripe.Event;
  nowIso?: string;
  stripe?: Stripe;
  config?: EnvConfig;
}): Promise<StripeWebhookProcessOutcome> {
  const nowIso = options.nowIso ?? new Date().toISOString();

  // Idempotency: store event first; if already processed successfully, short-circuit.
  const insert = await options.admin.from('billing_events').insert({
    event_id: options.event.id,
    type: options.event.type,
    payload: options.event,
    received_at: nowIso
  });
  if (insert.error && insert.error.code !== '23505') {
    throw new Error(insert.error.message);
  }

  if (insert.error && insert.error.code === '23505') {
    const { data: existing, error: existingError } = await options.admin
      .from('billing_events')
      .select('processed_at,processing_error')
      .eq('event_id', options.event.id)
      .maybeSingle();
    if (existingError) throw new Error(existingError.message);
    if (existing?.processed_at && !existing.processing_error) {
      return { processed: false, idempotent: true, updated_org_ids: [] };
    }
  }

  const updatedOrgs: string[] = [];

  try {
    if (options.event.type === 'checkout.session.completed') {
      const session = options.event.data.object as Stripe.Checkout.Session;
      const orgId =
        orgIdFromMetadata(session.metadata) || String((session as any).client_reference_id ?? '').trim();

      if (orgId) {
        const subscriptionId = session.subscription ? String(session.subscription) : null;
        const customerId = session.customer ? String(session.customer) : null;

        let currentPeriodEndIso: string | null = null;
        let plan: 'free' | 'pro' | 'team' | 'enterprise' = 'pro';
        let status: BillingCustomerStatus = 'active';

        if (subscriptionId && options.stripe && options.config) {
          const sub = await options.stripe.subscriptions.retrieve(subscriptionId, {
            expand: ['items.data.price']
          });
          currentPeriodEndIso = unixSecondsToIso(sub.current_period_end);
          status = mapStripeSubscriptionStatus(sub.status);
          const resolvedPlan = resolvePlanFromStripe({
            config: options.config,
            metadata: (sub.metadata as unknown as Record<string, unknown>) ?? session.metadata,
            priceIds: priceIdsFromSubscription(sub)
          });
          plan = status === 'inactive' ? 'free' : resolvedPlan.plan;
        } else {
          const metadataPlan = String((session.metadata as any)?.plan ?? '').trim().toLowerCase();
          if (metadataPlan === 'team' || metadataPlan === 'enterprise') plan = metadataPlan as any;
          if (metadataPlan === 'free') plan = 'free';
        }

        await upsertBilling({
          admin: options.admin,
          orgId,
          customerId,
          subscriptionId,
          plan,
          status,
          currentPeriodEndIso
        });
        invalidateEntitlementsCache(orgId);
        updatedOrgs.push(orgId);
      }
    }

    if (
      options.event.type === 'customer.subscription.updated' ||
      options.event.type === 'customer.subscription.deleted'
    ) {
      const sub = options.event.data.object as Stripe.Subscription;
      const subscriptionId = sub.id;
      const isDeleted = options.event.type === 'customer.subscription.deleted';

      // Prefer subscription metadata (set at checkout); fall back to Stripe customer metadata if needed.
      let orgId = orgIdFromMetadata(sub.metadata);
      if (!orgId && options.stripe && sub.customer) {
        const customer = await options.stripe.customers.retrieve(String(sub.customer));
        if (typeof customer !== 'string') {
          orgId = orgIdFromMetadata((customer as Stripe.Customer).metadata);
        }
      }

      if (orgId) {
        let subscription = sub;
        if (options.stripe && options.config) {
          subscription = await options.stripe.subscriptions.retrieve(subscriptionId, {
            expand: ['items.data.price']
          });
        }

        const status = isDeleted ? 'inactive' : mapStripeSubscriptionStatus(subscription.status);
        const currentPeriodEndIso = unixSecondsToIso(subscription.current_period_end);

        let plan: 'free' | 'pro' | 'team' | 'enterprise' = 'pro';
        if (options.config) {
          const resolvedPlan = resolvePlanFromStripe({
            config: options.config,
            metadata: subscription.metadata as unknown as Record<string, unknown>,
            priceIds: priceIdsFromSubscription(subscription)
          });
          plan = status === 'inactive' ? 'free' : resolvedPlan.plan;
        } else {
          const metadataPlan = String((subscription.metadata as any)?.plan ?? '').trim().toLowerCase();
          if (metadataPlan === 'team' || metadataPlan === 'enterprise') plan = metadataPlan as any;
          if (metadataPlan === 'free') plan = 'free';
          if (status === 'inactive') plan = 'free';
        }

        await upsertBilling({
          admin: options.admin,
          orgId,
          customerId: sub.customer ? String(sub.customer) : null,
          subscriptionId,
          plan,
          status,
          currentPeriodEndIso
        });
        invalidateEntitlementsCache(orgId);
        updatedOrgs.push(orgId);
      }
    }

    await options.admin
      .from('billing_events')
      .update({ processed_at: nowIso, processing_error: null })
      .eq('event_id', options.event.id);

    return { processed: true, idempotent: false, updated_org_ids: updatedOrgs };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Webhook processing failed';
    try {
      await options.admin
        .from('billing_events')
        .update({ processing_error: message })
        .eq('event_id', options.event.id);
    } catch {
      // Best-effort.
    }
    logEvent('error', 'stripe_webhook_process_error', {
      event_id: options.event.id,
      type: options.event.type,
      error: message
    });
    throw err;
  }
}

