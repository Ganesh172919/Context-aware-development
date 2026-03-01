import https from 'node:https';

export interface WebhookEvent {
  id: string;
  type: 'context.updated' | 'decision.locked' | 'goal.achieved';
  tenantId: string;
  payload: any;
}

export interface WebhookSubscription {
  targetUrl: string;
  events: WebhookEvent['type'][];
  secretPrefix: string;
}

export class WebhookDispatcher {
  private subscriptions = new Map<string, WebhookSubscription[]>();

  public subscribe(tenantId: string, subscription: WebhookSubscription) {
    if (!this.subscriptions.has(tenantId)) {
      this.subscriptions.set(tenantId, []);
    }
    this.subscriptions.get(tenantId)!.push(subscription);
  }

  public async dispatchEvent(event: WebhookEvent): Promise<void> {
    const tenantSubs = this.subscriptions.get(event.tenantId) || [];
    const relevantSubs = tenantSubs.filter(sub => sub.events.includes(event.type));

    for (const sub of relevantSubs) {
      // Mock HTTP POST to target URL
      console.log(`[Webhook -> ${sub.targetUrl}] Event: ${event.type}`);
    }
  }
}
