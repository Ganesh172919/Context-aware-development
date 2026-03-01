/**
 * Billing API Routes
 *
 * REST API endpoints for billing and subscription management.
 *
 * Endpoints:
 *   GET    /api/v1/billing/subscription     — Get current subscription
 *   POST   /api/v1/billing/subscribe        — Create/upgrade subscription
 *   POST   /api/v1/billing/cancel           — Cancel subscription
 *   GET    /api/v1/billing/usage            — Get usage summary
 *   GET    /api/v1/billing/invoices         — List invoices
 *   GET    /api/v1/billing/cost-analysis    — Get cost optimization report
 */

import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('billing-routes');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface SubscriptionResponse {
  id: string;
  tier: 'free' | 'pro' | 'enterprise';
  status: 'active' | 'cancelled' | 'past_due' | 'trialing';
  currentPeriodStart: string;
  currentPeriodEnd: string;
  cancelAtPeriodEnd: boolean;
  limits: {
    maxContextUnits: number;
    maxAgentRuns: number;
    maxApiRequests: number;
    maxPlugins: number;
    maxTeamMembers: number;
  };
  usage: {
    contextUnits: number;
    agentRuns: number;
    apiRequests: number;
    plugins: number;
    teamMembers: number;
  };
}

export interface UsageSummaryResponse {
  period: { from: string; to: string };
  totals: {
    agentRuns: number;
    apiCalls: number;
    tokensConsumed: number;
    computeMinutes: number;
    storageUsedMb: number;
  };
  daily: Array<{
    date: string;
    agentRuns: number;
    apiCalls: number;
    tokensConsumed: number;
  }>;
  topOperations: Array<{
    operation: string;
    count: number;
    tokensUsed: number;
  }>;
}

export interface InvoiceResponse {
  id: string;
  amount: number;
  currency: string;
  status: 'paid' | 'open' | 'void' | 'uncollectible';
  invoiceDate: string;
  dueDate: string;
  pdfUrl?: string;
  lineItems: Array<{
    description: string;
    quantity: number;
    unitPrice: number;
    amount: number;
  }>;
}

// ---------------------------------------------------------------------------
// Route handlers
// ---------------------------------------------------------------------------

/**
 * Get current subscription details.
 */
export function handleGetSubscription(userId: string): SubscriptionResponse {
  log.debug('Get subscription', { userId });

  // In production, this would fetch from the billing service
  return {
    id: `sub_${userId}`,
    tier: 'pro',
    status: 'active',
    currentPeriodStart: new Date(Date.now() - 15 * 86400000).toISOString(),
    currentPeriodEnd: new Date(Date.now() + 15 * 86400000).toISOString(),
    cancelAtPeriodEnd: false,
    limits: {
      maxContextUnits: -1,       // unlimited
      maxAgentRuns: 2000,
      maxApiRequests: 10_000,
      maxPlugins: -1,
      maxTeamMembers: 5,
    },
    usage: {
      contextUnits: 47,
      agentRuns: 312,
      apiRequests: 4_521,
      plugins: 3,
      teamMembers: 2,
    },
  };
}

/**
 * Subscribe or upgrade.
 */
export function handleSubscribe(request: {
  tier: 'pro' | 'enterprise';
  paymentMethodId?: string;
  billingEmail?: string;
}): { success: boolean; subscriptionId: string; message: string } {
  log.info('Subscribe request', { tier: request.tier });

  return {
    success: true,
    subscriptionId: `sub_${Date.now()}`,
    message: `Successfully subscribed to ${request.tier} plan`,
  };
}

/**
 * Cancel subscription.
 */
export function handleCancelSubscription(userId: string, options?: {
  cancelImmediately?: boolean;
  reason?: string;
}): { success: boolean; cancelAt: string; message: string } {
  log.info('Cancel subscription', { userId, reason: options?.reason });

  const cancelAt = options?.cancelImmediately
    ? new Date().toISOString()
    : new Date(Date.now() + 30 * 86400000).toISOString();

  return {
    success: true,
    cancelAt,
    message: options?.cancelImmediately
      ? 'Subscription cancelled immediately'
      : 'Subscription will be cancelled at end of current period',
  };
}

/**
 * Get usage summary.
 */
export function handleGetUsage(userId: string, options?: {
  days?: number;
}): UsageSummaryResponse {
  const days = options?.days ?? 30;
  const from = new Date(Date.now() - days * 86400000);
  const to = new Date();

  // Generate sample daily data
  const daily = [];
  for (let i = 0; i < Math.min(days, 30); i++) {
    const date = new Date(from.getTime() + i * 86400000);
    daily.push({
      date: date.toISOString().split('T')[0]!,
      agentRuns: Math.floor(Math.random() * 20) + 5,
      apiCalls: Math.floor(Math.random() * 200) + 50,
      tokensConsumed: Math.floor(Math.random() * 50000) + 10000,
    });
  }

  return {
    period: { from: from.toISOString(), to: to.toISOString() },
    totals: {
      agentRuns: daily.reduce((s, d) => s + d.agentRuns, 0),
      apiCalls: daily.reduce((s, d) => s + d.apiCalls, 0),
      tokensConsumed: daily.reduce((s, d) => s + d.tokensConsumed, 0),
      computeMinutes: Math.floor(daily.reduce((s, d) => s + d.agentRuns * 0.5, 0)),
      storageUsedMb: 47,
    },
    daily,
    topOperations: [
      { operation: 'code_generation', count: 156, tokensUsed: 312000 },
      { operation: 'code_review', count: 89, tokensUsed: 89000 },
      { operation: 'test_generation', count: 67, tokensUsed: 134000 },
    ],
  };
}

/**
 * List invoices.
 */
export function handleListInvoices(userId: string, options?: {
  limit?: number;
}): { invoices: InvoiceResponse[]; total: number } {
  log.debug('List invoices', { userId });

  const invoices: InvoiceResponse[] = [
    {
      id: 'inv_001',
      amount: 29.00,
      currency: 'usd',
      status: 'paid',
      invoiceDate: new Date(Date.now() - 30 * 86400000).toISOString(),
      dueDate: new Date(Date.now() - 30 * 86400000).toISOString(),
      lineItems: [
        { description: 'Pro Plan (monthly)', quantity: 1, unitPrice: 29.00, amount: 29.00 },
      ],
    },
    {
      id: 'inv_002',
      amount: 29.00,
      currency: 'usd',
      status: 'open',
      invoiceDate: new Date().toISOString(),
      dueDate: new Date(Date.now() + 15 * 86400000).toISOString(),
      lineItems: [
        { description: 'Pro Plan (monthly)', quantity: 1, unitPrice: 29.00, amount: 29.00 },
      ],
    },
  ];

  return {
    invoices: invoices.slice(0, options?.limit ?? 20),
    total: invoices.length,
  };
}
