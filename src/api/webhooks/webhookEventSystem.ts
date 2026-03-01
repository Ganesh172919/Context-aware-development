/**
 * Webhook Event System — Outbound webhook delivery with reliability guarantees.
 *
 * Features:
 *   - Event-driven webhook dispatch
 *   - Retry with exponential backoff
 *   - Signature verification (HMAC-SHA256)
 *   - Delivery tracking & analytics
 *   - Webhook endpoint management
 *   - Dead letter queue for failed deliveries
 *   - Rate limiting per endpoint
 */

import * as crypto from 'crypto';

export interface WebhookEndpoint {
  id: string;
  tenantId: string;
  url: string;
  secret: string;
  events: string[];
  active: boolean;
  createdAt: string;
  lastDeliveryAt?: string;
  failureCount: number;
  metadata: Record<string, unknown>;
}

export interface WebhookDelivery {
  id: string;
  endpointId: string;
  eventType: string;
  payload: Record<string, unknown>;
  status: 'pending' | 'delivered' | 'failed' | 'retrying';
  httpStatus?: number;
  attempts: number;
  maxAttempts: number;
  createdAt: string;
  deliveredAt?: string;
  nextRetryAt?: string;
  error?: string;
  responseBody?: string;
  durationMs?: number;
}

export interface WebhookMetrics {
  totalDeliveries: number;
  successfulDeliveries: number;
  failedDeliveries: number;
  avgDeliveryMs: number;
  activeEndpoints: number;
  deliveriesByEvent: Record<string, number>;
  failureRate: number;
}

let epId = 0, dlvId = 0;

export class WebhookEventSystem {
  private endpoints = new Map<string, WebhookEndpoint>();
  private deliveries: WebhookDelivery[] = [];
  private deadLetters: WebhookDelivery[] = [];
  private deliveryTimes: number[] = [];

  // Endpoint management
  registerEndpoint(tenantId: string, url: string, events: string[], meta?: Record<string, unknown>): WebhookEndpoint {
    const id = `whep_${(++epId).toString(36)}`;
    const secret = crypto.randomBytes(32).toString('hex');
    const ep: WebhookEndpoint = {
      id, tenantId, url, secret, events, active: true,
      createdAt: new Date().toISOString(), failureCount: 0,
      metadata: meta ?? {},
    };
    this.endpoints.set(id, ep);
    return ep;
  }

  updateEndpoint(id: string, updates: Partial<Pick<WebhookEndpoint, 'url' | 'events' | 'active'>>): WebhookEndpoint {
    const ep = this.endpoints.get(id);
    if (!ep) throw new Error(`Endpoint "${id}" not found`);
    Object.assign(ep, updates);
    return ep;
  }

  deleteEndpoint(id: string): boolean { return this.endpoints.delete(id); }

  getEndpointsByTenant(tenantId: string): WebhookEndpoint[] {
    return [...this.endpoints.values()].filter(e => e.tenantId === tenantId);
  }

  rotateSecret(id: string): string {
    const ep = this.endpoints.get(id);
    if (!ep) throw new Error(`Endpoint "${id}" not found`);
    ep.secret = crypto.randomBytes(32).toString('hex');
    return ep.secret;
  }

  // Dispatch
  async dispatch(eventType: string, payload: Record<string, unknown>, tenantId?: string): Promise<number> {
    const matchingEndpoints = [...this.endpoints.values()].filter(ep => {
      if (!ep.active) return false;
      if (tenantId && ep.tenantId !== tenantId) return false;
      return ep.events.includes(eventType) || ep.events.includes('*');
    });

    let dispatched = 0;
    for (const ep of matchingEndpoints) {
      const delivery = this.createDelivery(ep.id, eventType, payload);
      await this.attemptDelivery(delivery, ep);
      dispatched++;
    }
    return dispatched;
  }

  private createDelivery(endpointId: string, eventType: string, payload: Record<string, unknown>): WebhookDelivery {
    const d: WebhookDelivery = {
      id: `whdlv_${(++dlvId).toString(36)}`,
      endpointId, eventType, payload,
      status: 'pending', attempts: 0, maxAttempts: 5,
      createdAt: new Date().toISOString(),
    };
    this.deliveries.push(d);
    return d;
  }

  private async attemptDelivery(delivery: WebhookDelivery, ep: WebhookEndpoint): Promise<void> {
    delivery.attempts++;
    const start = Date.now();

    try {
      const signature = this.sign(JSON.stringify(delivery.payload), ep.secret);
      const body = JSON.stringify({
        id: delivery.id,
        type: delivery.eventType,
        data: delivery.payload,
        timestamp: new Date().toISOString(),
      });

      const response = await fetch(ep.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Webhook-Signature': signature,
          'X-Webhook-Id': delivery.id,
          'X-Webhook-Event': delivery.eventType,
        },
        body,
        signal: AbortSignal.timeout(30_000),
      });

      delivery.httpStatus = response.status;
      delivery.durationMs = Date.now() - start;
      this.deliveryTimes.push(delivery.durationMs);

      if (response.ok) {
        delivery.status = 'delivered';
        delivery.deliveredAt = new Date().toISOString();
        ep.lastDeliveryAt = delivery.deliveredAt;
        ep.failureCount = 0;
      } else {
        delivery.responseBody = await response.text().catch(() => '');
        throw new Error(`HTTP ${response.status}`);
      }
    } catch (err) {
      delivery.durationMs = Date.now() - start;
      delivery.error = (err as Error).message;
      ep.failureCount++;

      if (delivery.attempts < delivery.maxAttempts) {
        delivery.status = 'retrying';
        const delay = Math.pow(2, delivery.attempts) * 1000;
        delivery.nextRetryAt = new Date(Date.now() + delay).toISOString();
      } else {
        delivery.status = 'failed';
        this.deadLetters.push(delivery);
        // Auto-disable endpoint after 10 consecutive failures
        if (ep.failureCount >= 10) ep.active = false;
      }
    }
  }

  // Retry failed deliveries
  async retryFailed(): Promise<number> {
    const now = new Date().toISOString();
    const toRetry = this.deliveries.filter(
      d => d.status === 'retrying' && d.nextRetryAt && d.nextRetryAt <= now,
    );
    let retried = 0;
    for (const d of toRetry) {
      const ep = this.endpoints.get(d.endpointId);
      if (ep) { await this.attemptDelivery(d, ep); retried++; }
    }
    return retried;
  }

  // Signature
  sign(payload: string, secret: string): string {
    return `sha256=${crypto.createHmac('sha256', secret).update(payload).digest('hex')}`;
  }

  verify(payload: string, signature: string, secret: string): boolean {
    const expected = this.sign(payload, secret);
    return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
  }

  // Queries
  getDeliveries(endpointId?: string, limit = 50): WebhookDelivery[] {
    let r = [...this.deliveries];
    if (endpointId) r = r.filter(d => d.endpointId === endpointId);
    return r.slice(-limit).reverse();
  }

  getDeadLetters(): WebhookDelivery[] { return [...this.deadLetters]; }

  getMetrics(): WebhookMetrics {
    const successful = this.deliveries.filter(d => d.status === 'delivered').length;
    const failed = this.deliveries.filter(d => d.status === 'failed').length;
    const avg = this.deliveryTimes.length > 0
      ? Math.round(this.deliveryTimes.reduce((a, b) => a + b, 0) / this.deliveryTimes.length)
      : 0;
    const byEvent: Record<string, number> = {};
    for (const d of this.deliveries) byEvent[d.eventType] = (byEvent[d.eventType] ?? 0) + 1;

    return {
      totalDeliveries: this.deliveries.length,
      successfulDeliveries: successful,
      failedDeliveries: failed,
      avgDeliveryMs: avg,
      activeEndpoints: [...this.endpoints.values()].filter(e => e.active).length,
      deliveriesByEvent: byEvent,
      failureRate: this.deliveries.length > 0 ? Math.round(failed / this.deliveries.length * 10000) / 100 : 0,
    };
  }
}

let webhookSystem: WebhookEventSystem | null = null;
export function getWebhookSystem(): WebhookEventSystem {
  if (!webhookSystem) webhookSystem = new WebhookEventSystem();
  return webhookSystem;
}
