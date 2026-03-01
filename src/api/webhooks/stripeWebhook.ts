/**
 * Stripe Webhook Handlers — Processes Stripe webhook events
 * with signature verification, idempotent processing, and
 * subscription lifecycle management.
 *
 * Events handled:
 *   - checkout.session.completed
 *   - customer.subscription.created / updated / deleted
 *   - invoice.payment_succeeded / payment_failed
 *   - customer.subscription.trial_will_end
 *
 * @module api/webhooks/stripeWebhook
 */

import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('stripe-webhook');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface StripeEvent {
  id: string;
  type: string;
  created: number;
  data: {
    object: Record<string, unknown>;
    previous_attributes?: Record<string, unknown>;
  };
  livemode: boolean;
  api_version: string;
}

export interface WebhookConfig {
  /** Stripe webhook signing secret */
  signingSecret: string;
  /** Tolerance for timestamp verification in seconds (default: 300) */
  toleranceSeconds?: number;
  /** Event deduplication window in ms (default: 86400000 = 24hr) */
  deduplicationWindowMs?: number;
}

export interface WebhookResult {
  success: boolean;
  eventId: string;
  eventType: string;
  action?: string;
  error?: string;
}

type EventHandler = (event: StripeEvent) => Promise<WebhookResult>;

// ---------------------------------------------------------------------------
// Signature Verification
// ---------------------------------------------------------------------------

/**
 * Verify Stripe webhook signature using the `stripe-signature` header.
 *
 * Signature format: `t=timestamp,v1=signature[,v1=signature...]`
 */
export async function verifyWebhookSignature(
  payload: string,
  signatureHeader: string,
  secret: string,
  toleranceSeconds: number = 300,
): Promise<{ verified: boolean; timestamp?: number; error?: string }> {
  try {
    const elements = signatureHeader.split(',');
    const timestampStr = elements.find((e) => e.startsWith('t='));
    const signatures = elements.filter((e) => e.startsWith('v1='));

    if (!timestampStr || signatures.length === 0) {
      return { verified: false, error: 'Invalid signature header format' };
    }

    const timestamp = parseInt(timestampStr.slice(2), 10);
    if (isNaN(timestamp)) {
      return { verified: false, error: 'Invalid timestamp in signature header' };
    }

    // Check timestamp tolerance
    const now = Math.floor(Date.now() / 1000);
    if (Math.abs(now - timestamp) > toleranceSeconds) {
      return { verified: false, timestamp, error: 'Timestamp outside tolerance window' };
    }

    // Compute expected signature
    const signedPayload = `${timestamp}.${payload}`;
    const crypto = await import('node:crypto');
    const expectedSignature = crypto
      .createHmac('sha256', secret)
      .update(signedPayload)
      .digest('hex');

    // Compare against provided signatures (v1=...)
    const matched = signatures.some((sig) => {
      const provided = sig.slice(3);
      return crypto.timingSafeEqual(
        Buffer.from(expectedSignature),
        Buffer.from(provided),
      );
    });

    return { verified: matched, timestamp };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Verification failed';
    return { verified: false, error: message };
  }
}

// ---------------------------------------------------------------------------
// Webhook Processor
// ---------------------------------------------------------------------------

export class StripeWebhookProcessor {
  private config: Required<WebhookConfig>;
  private handlers = new Map<string, EventHandler>();
  private processedEvents = new Map<string, number>(); // eventId → timestamp
  private cleanupIntervalId: ReturnType<typeof setInterval> | null = null;

  constructor(config: WebhookConfig) {
    this.config = {
      toleranceSeconds: 300,
      deduplicationWindowMs: 86_400_000,
      ...config,
    };

    // Periodic cleanup of deduplication cache
    this.cleanupIntervalId = setInterval(() => this.cleanupDeduplication(), 3_600_000);

    // Register default handlers
    this.registerDefaultHandlers();
  }

  // ---- Handler Registration -----------------------------------------------

  /** Register a handler for a specific event type. */
  on(eventType: string, handler: EventHandler): void {
    this.handlers.set(eventType, handler);
    log.debug(`Registered webhook handler: ${eventType}`);
  }

  // ---- Event Processing ---------------------------------------------------

  /**
   * Process an incoming webhook event.
   * Verifies signature, deduplicates, and dispatches to handler.
   */
  async processWebhook(
    payload: string,
    signatureHeader: string,
  ): Promise<WebhookResult> {
    // 1. Verify signature
    const verification = await verifyWebhookSignature(
      payload,
      signatureHeader,
      this.config.signingSecret,
      this.config.toleranceSeconds,
    );

    if (!verification.verified) {
      log.warn('Webhook signature verification failed', { error: verification.error });
      return {
        success: false,
        eventId: 'unknown',
        eventType: 'unknown',
        error: `Signature verification failed: ${verification.error}`,
      };
    }

    // 2. Parse event
    let event: StripeEvent;
    try {
      event = JSON.parse(payload) as StripeEvent;
    } catch {
      return {
        success: false,
        eventId: 'unknown',
        eventType: 'unknown',
        error: 'Invalid JSON payload',
      };
    }

    // 3. Deduplication check
    if (this.processedEvents.has(event.id)) {
      log.debug('Duplicate webhook event, skipping', { eventId: event.id, eventType: event.type });
      return {
        success: true,
        eventId: event.id,
        eventType: event.type,
        action: 'deduplicated',
      };
    }

    // 4. Dispatch to handler
    const handler = this.handlers.get(event.type);
    if (!handler) {
      log.debug('No handler for webhook event type', { eventType: event.type });
      return {
        success: true,
        eventId: event.id,
        eventType: event.type,
        action: 'ignored',
      };
    }

    try {
      log.info('Processing webhook event', { eventId: event.id, eventType: event.type });
      const result = await handler(event);

      // Mark as processed
      this.processedEvents.set(event.id, Date.now());

      return result;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Handler execution failed';
      log.error('Webhook handler failed', { eventId: event.id, eventType: event.type, error: message });
      return {
        success: false,
        eventId: event.id,
        eventType: event.type,
        error: message,
      };
    }
  }

  // ---- Default Handlers ---------------------------------------------------

  private registerDefaultHandlers(): void {
    this.on('checkout.session.completed', async (event) => {
      const session = event.data.object;
      log.info('Checkout session completed', {
        sessionId: session.id,
        customerId: session.customer,
        subscriptionId: session.subscription,
      });
      return {
        success: true,
        eventId: event.id,
        eventType: event.type,
        action: 'subscription_created',
      };
    });

    this.on('customer.subscription.created', async (event) => {
      const subscription = event.data.object;
      log.info('Subscription created', {
        subscriptionId: subscription.id,
        customerId: subscription.customer,
        status: subscription.status,
      });
      return {
        success: true,
        eventId: event.id,
        eventType: event.type,
        action: 'subscription_provisioned',
      };
    });

    this.on('customer.subscription.updated', async (event) => {
      const subscription = event.data.object;
      const previous = event.data.previous_attributes;
      log.info('Subscription updated', {
        subscriptionId: subscription.id,
        previousAttributes: Object.keys(previous ?? {}),
      });
      return {
        success: true,
        eventId: event.id,
        eventType: event.type,
        action: 'subscription_updated',
      };
    });

    this.on('customer.subscription.deleted', async (event) => {
      const subscription = event.data.object;
      log.info('Subscription canceled', { subscriptionId: subscription.id });
      return {
        success: true,
        eventId: event.id,
        eventType: event.type,
        action: 'subscription_canceled',
      };
    });

    this.on('invoice.payment_succeeded', async (event) => {
      const invoice = event.data.object;
      log.info('Payment succeeded', {
        invoiceId: invoice.id,
        amountPaid: invoice.amount_paid,
        customerId: invoice.customer,
      });
      return {
        success: true,
        eventId: event.id,
        eventType: event.type,
        action: 'payment_recorded',
      };
    });

    this.on('invoice.payment_failed', async (event) => {
      const invoice = event.data.object;
      log.warn('Payment failed', {
        invoiceId: invoice.id,
        amountDue: invoice.amount_due,
        customerId: invoice.customer,
        attemptCount: invoice.attempt_count,
      });
      return {
        success: true,
        eventId: event.id,
        eventType: event.type,
        action: 'payment_failure_recorded',
      };
    });

    this.on('customer.subscription.trial_will_end', async (event) => {
      const subscription = event.data.object;
      log.info('Trial ending soon', {
        subscriptionId: subscription.id,
        trialEnd: subscription.trial_end,
      });
      return {
        success: true,
        eventId: event.id,
        eventType: event.type,
        action: 'trial_ending_notification',
      };
    });
  }

  // ---- Cleanup ------------------------------------------------------------

  private cleanupDeduplication(): void {
    const cutoff = Date.now() - this.config.deduplicationWindowMs;
    let removed = 0;
    for (const [eventId, timestamp] of this.processedEvents) {
      if (timestamp < cutoff) {
        this.processedEvents.delete(eventId);
        removed++;
      }
    }
    if (removed > 0) {
      log.debug(`Cleaned up ${removed} deduplicated webhook events`);
    }
  }

  destroy(): void {
    if (this.cleanupIntervalId) {
      clearInterval(this.cleanupIntervalId);
      this.cleanupIntervalId = null;
    }
  }

  /** Get processing stats. */
  getStats(): { totalProcessed: number; handlerCount: number } {
    return {
      totalProcessed: this.processedEvents.size,
      handlerCount: this.handlers.size,
    };
  }
}
