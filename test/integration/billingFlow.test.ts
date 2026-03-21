/**
 * Integration Test: Billing Flow
 *
 * Tests the billing orchestrator's end-to-end billing lifecycle.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';

import type { BillingOrchestrator } from '../../src/billing/billingOrchestrator.js';
import {
  getBillingOrchestrator,
  resetBillingOrchestrator
} from '../../src/billing/billingOrchestrator.js';
import {
  resetSubscriptionManager,
  getSubscriptionManager
} from '../../src/billing/subscriptionManager.js';
import { resetUsageMeter } from '../../src/billing/usageMeter.js';
import { resetTokenTracker, getTokenTracker } from '../../src/billing/tokenTracker.js';

describe('Billing Flow Integration', () => {
  let orchestrator: BillingOrchestrator;

  beforeEach(() => {
    resetBillingOrchestrator();
    resetSubscriptionManager();
    resetUsageMeter();
    resetTokenTracker();
    orchestrator = getBillingOrchestrator();
  });

  afterEach(() => {
    resetBillingOrchestrator();
    resetSubscriptionManager();
    resetUsageMeter();
    resetTokenTracker();
  });

  it('should enforce token budgets per tier', async () => {
    const signup = await orchestrator.signup('budget-user-001');
    expect(signup.tokenBudget.maxTokensPerMonth).toBe(50_000);

    const tracker = getTokenTracker();
    const budgetCheck = tracker.checkBudget('budget-user-001');
    expect(budgetCheck.withinBudget).toBe(true);
  });

  it('should track subscription tier correctly after upgrade', async () => {
    await orchestrator.signup('tier-user-001');
    const subMgr = getSubscriptionManager();
    expect(subMgr.getEffectiveTier('tier-user-001')).toBe('free');

    await orchestrator.upgrade('tier-user-001', 'pro');
    expect(subMgr.getEffectiveTier('tier-user-001')).toBe('pro');
  });

  it('should generate consistent revenue snapshots', async () => {
    await orchestrator.signup('rev-snap-001', { tier: 'pro' });

    const snapshot1 = orchestrator.getRevenueSnapshot();
    const snapshot2 = orchestrator.getRevenueSnapshot();

    expect(snapshot1.totalRevenueCents).toBe(snapshot2.totalRevenueCents);
    expect(snapshot1.mrrCents).toBe(snapshot2.mrrCents);
  });

  it('should handle full lifecycle: signup → upgrade → downgrade', async () => {
    // Signup
    const signup = await orchestrator.signup('lifecycle-001');
    expect(signup.subscription.tier).toBe('free');

    // Upgrade
    const upgraded = await orchestrator.upgrade('lifecycle-001', 'pro');
    expect(upgraded.newTier).toBe('pro');

    // Downgrade
    const downgraded = await orchestrator.downgrade('lifecycle-001', 'free');
    expect(downgraded.tier).toBe('free');
  });
});
