import { WebhookDispatcher, getWebhookDispatcher, resetWebhookDispatcher } from '../api/webhookDispatcher.js';

export { WebhookDispatcher, getWebhookDispatcher, resetWebhookDispatcher };

export function getWebhookManager(): WebhookDispatcher {
  return getWebhookDispatcher();
}
