/**
 * Webhook Dispatcher — Outbound webhook delivery with retry, signing,
 * and delivery tracking.
 *
 * Features:
 *   - HMAC-SHA256 request signing
 *   - Exponential backoff retry (up to 5 attempts)
 *   - Delivery status tracking with timestamps
 *   - Configurable timeout per endpoint
 *   - Dead-letter storage for failed deliveries
 *   - Event filtering per subscription
 *
 * Usage:
 *   const dispatcher = getWebhookDispatcher();
 *   dispatcher.registerEndpoint({
 *     id: 'wh_123',
 *     url: 'https://example.com/webhook',
 *     secret: 'whsec_...',
 *     events: ['agent.run.completed'],
 *   });
 *   await dispatcher.dispatch('agent.run.completed', payload);
 */

import { createHash, createHmac } from 'node:crypto';
import { createLogger } from '../core/logging/logger.js';
import { getEventBus, EventTopics } from '../core/events/eventBus.js';

const log = createLogger('webhook-dispatcher');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface WebhookEndpoint {
  id: string;
  url: string;
  secret: string;
  /** Event types this endpoint subscribes to. Empty = all events. */
  events: string[];
  /** Whether the endpoint is active. */
  active: boolean;
  /** Timeout in ms for each delivery attempt. Default: 10_000. */
  timeoutMs?: number;
  /** Custom headers to include in each request. */
  headers?: Record<string, string>;
  /** Tenant/user that owns this webhook. */
  ownerId?: string;
}

export interface WebhookDelivery {
  id: string;
  endpointId: string;
  event: string;
  payload: unknown;
  status: 'pending' | 'delivered' | 'failed';
  attempts: number;
  maxAttempts: number;
  lastAttemptAt: string | null;
  lastError: string | null;
  httpStatus: number | null;
  createdAt: string;
  completedAt: string | null;
}

export interface WebhookStats {
  totalDeliveries: number;
  successful: number;
  failed: number;
  pending: number;
  successRate: number;
}

// ---------------------------------------------------------------------------
// Webhook Dispatcher
// ---------------------------------------------------------------------------

export class WebhookDispatcher {
  private endpoints = new Map<string, WebhookEndpoint>();
  private deliveries: WebhookDelivery[] = [];
  private deadLetter: WebhookDelivery[] = [];
  private readonly maxDeliveryHistory: number;
  private readonly maxRetries: number;
  private deliveryIdCounter = 0;

  constructor(options?: { maxDeliveryHistory?: number; maxRetries?: number }) {
    this.maxDeliveryHistory = options?.maxDeliveryHistory ?? 1000;
    this.maxRetries = options?.maxRetries ?? 5;
  }

  /**
   * Register a webhook endpoint.
   */
  registerEndpoint(endpoint: WebhookEndpoint): void {
    this.endpoints.set(endpoint.id, { ...endpoint });
    log.info('Webhook endpoint registered', {
      id: endpoint.id,
      url: endpoint.url,
      events: endpoint.events,
    });
  }

  /**
   * Remove a webhook endpoint.
   */
  removeEndpoint(id: string): boolean {
    const removed = this.endpoints.delete(id);
    if (removed) {
      log.info('Webhook endpoint removed', { id });
    }
    return removed;
  }

  /**
   * Update an existing endpoint.
   */
  updateEndpoint(id: string, updates: Partial<Omit<WebhookEndpoint, 'id'>>): boolean {
    const existing = this.endpoints.get(id);
    if (!existing) return false;

    this.endpoints.set(id, { ...existing, ...updates });
    log.debug('Webhook endpoint updated', { id });
    return true;
  }

  /**
   * Dispatch an event to all matching endpoints.
   */
  async dispatch(event: string, payload: unknown): Promise<WebhookDelivery[]> {
    const matchingEndpoints = this.getMatchingEndpoints(event);

    if (matchingEndpoints.length === 0) {
      log.debug('No webhook endpoints match event', { event });
      return [];
    }

    log.info('Dispatching webhook event', {
      event,
      endpointCount: matchingEndpoints.length,
    });

    const results: WebhookDelivery[] = [];

    for (const endpoint of matchingEndpoints) {
      const delivery = await this.deliverWithRetry(endpoint, event, payload);
      results.push(delivery);
    }

    return results;
  }

  /**
   * Get delivery history.
   */
  getDeliveries(options?: {
    endpointId?: string;
    status?: WebhookDelivery['status'];
    limit?: number;
  }): WebhookDelivery[] {
    let result = [...this.deliveries];

    if (options?.endpointId) {
      result = result.filter((d) => d.endpointId === options.endpointId);
    }
    if (options?.status) {
      result = result.filter((d) => d.status === options.status);
    }

    return result.slice(-(options?.limit ?? 50));
  }

  /**
   * Get dead-letter entries (permanently failed deliveries).
   */
  getDeadLetterQueue(): WebhookDelivery[] {
    return [...this.deadLetter];
  }

  /**
   * Retry a failed delivery from the dead-letter queue.
   */
  async retryDeadLetter(deliveryId: string): Promise<WebhookDelivery | null> {
    const idx = this.deadLetter.findIndex((d) => d.id === deliveryId);
    if (idx === -1) return null;

    const entry = this.deadLetter[idx];
    if (!entry) return null;
    const endpoint = this.endpoints.get(entry.endpointId);
    if (!endpoint) return null;

    // Remove from dead letter
    this.deadLetter.splice(idx, 1);

    // Retry
    return this.deliverWithRetry(endpoint, entry.event, entry.payload);
  }

  /**
   * Get all registered endpoints.
   */
  listEndpoints(): WebhookEndpoint[] {
    return [...this.endpoints.values()];
  }

  /**
   * Get webhook statistics.
   */
  getStats(): WebhookStats {
    const total = this.deliveries.length;
    const successful = this.deliveries.filter((d) => d.status === 'delivered').length;
    const failed = this.deliveries.filter((d) => d.status === 'failed').length;
    const pending = this.deliveries.filter((d) => d.status === 'pending').length;

    return {
      totalDeliveries: total,
      successful,
      failed,
      pending,
      successRate: total > 0 ? successful / total : 0,
    };
  }

  /**
   * Generate HMAC-SHA256 signature for a payload.
   */
  static sign(payload: string, secret: string): string {
    return createHmac('sha256', secret).update(payload).digest('hex');
  }

  /**
   * Verify a webhook signature.
   */
  static verify(payload: string, secret: string, signature: string): boolean {
    const expected = WebhookDispatcher.sign(payload, secret);
    // Constant-time comparison
    if (expected.length !== signature.length) return false;
    let result = 0;
    for (let i = 0; i < expected.length; i++) {
      result |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
    }
    return result === 0;
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  private getMatchingEndpoints(event: string): WebhookEndpoint[] {
    return [...this.endpoints.values()].filter((ep) => {
      if (!ep.active) return false;
      if (ep.events.length === 0) return true; // subscribe to all
      return ep.events.some((pattern) => {
        if (pattern === event) return true;
        if (pattern.endsWith('.*')) {
          const prefix = pattern.slice(0, -2);
          return event.startsWith(prefix + '.');
        }
        return false;
      });
    });
  }

  private async deliverWithRetry(
    endpoint: WebhookEndpoint,
    event: string,
    payload: unknown,
  ): Promise<WebhookDelivery> {
    const delivery: WebhookDelivery = {
      id: `whd_${++this.deliveryIdCounter}_${Date.now()}`,
      endpointId: endpoint.id,
      event,
      payload,
      status: 'pending',
      attempts: 0,
      maxAttempts: this.maxRetries,
      lastAttemptAt: null,
      lastError: null,
      httpStatus: null,
      createdAt: new Date().toISOString(),
      completedAt: null,
    };

    for (let attempt = 1; attempt <= this.maxRetries; attempt++) {
      delivery.attempts = attempt;
      delivery.lastAttemptAt = new Date().toISOString();

      try {
        const result = await this.attemptDelivery(endpoint, event, payload);
        delivery.httpStatus = result.status;

        if (result.status >= 200 && result.status < 300) {
          delivery.status = 'delivered';
          delivery.completedAt = new Date().toISOString();

          getEventBus().emitSync(EventTopics.WEBHOOK_DELIVERED, {
            timestamp: new Date().toISOString(),
            deliveryId: delivery.id,
            endpointId: endpoint.id,
            event,
          });

          break;
        } else {
          delivery.lastError = `HTTP ${result.status}: ${result.body}`;
          log.warn('Webhook delivery non-2xx', {
            deliveryId: delivery.id,
            attempt,
            status: result.status,
          });
        }
      } catch (err) {
        delivery.lastError = err instanceof Error ? err.message : String(err);
        log.warn('Webhook delivery error', {
          deliveryId: delivery.id,
          attempt,
          error: delivery.lastError,
        });
      }

      // Wait before retry (exponential backoff: 1s, 2s, 4s, 8s, 16s)
      if (attempt < this.maxRetries) {
        const delayMs = Math.min(1000 * Math.pow(2, attempt - 1), 30_000);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }

    if (delivery.status === 'pending') {
      delivery.status = 'failed';
      delivery.completedAt = new Date().toISOString();

      // Move to dead-letter queue
      this.deadLetter.push({ ...delivery });

      getEventBus().emitSync(EventTopics.WEBHOOK_FAILED, {
        timestamp: new Date().toISOString(),
        deliveryId: delivery.id,
        endpointId: endpoint.id,
        event,
        error: delivery.lastError,
      });
    }

    // Record delivery
    this.deliveries.push(delivery);
    if (this.deliveries.length > this.maxDeliveryHistory) {
      this.deliveries.splice(0, this.deliveries.length - this.maxDeliveryHistory);
    }

    return delivery;
  }

  private async attemptDelivery(
    endpoint: WebhookEndpoint,
    event: string,
    payload: unknown,
  ): Promise<{ status: number; body: string }> {
    const bodyStr = JSON.stringify({
      event,
      data: payload,
      timestamp: new Date().toISOString(),
      webhookId: endpoint.id,
    });

    const signature = WebhookDispatcher.sign(bodyStr, endpoint.secret);
    const timeoutMs = endpoint.timeoutMs ?? 10_000;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(endpoint.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Webhook-Signature': signature,
          'X-Webhook-Event': event,
          'X-Webhook-Id': endpoint.id,
          'User-Agent': 'ContextOS-Webhook/1.0',
          ...(endpoint.headers ?? {}),
        },
        body: bodyStr,
        signal: controller.signal,
      });

      const responseBody = await response.text();
      return { status: response.status, body: responseBody };
    } finally {
      clearTimeout(timeout);
    }
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: WebhookDispatcher | null = null;

export function getWebhookDispatcher(): WebhookDispatcher {
  if (!_instance) {
    _instance = new WebhookDispatcher();
  }
  return _instance;
}

export function resetWebhookDispatcher(): void {
  _instance = null;
}
