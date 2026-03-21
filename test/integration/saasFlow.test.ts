/**
 * Integration Test: SaaS Flow
 *
 * Tests the end-to-end SaaS lifecycle:
 *   Signup → Feature Gate → Usage Recording → Upgrade → Revenue
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';

// Billing
import type { BillingOrchestrator } from '../../src/billing/billingOrchestrator.js';
import {
  getBillingOrchestrator,
  resetBillingOrchestrator
} from '../../src/billing/billingOrchestrator.js';
import { resetSubscriptionManager } from '../../src/billing/subscriptionManager.js';
import { resetUsageMeter, getUsageMeter } from '../../src/billing/usageMeter.js';
import { resetTokenTracker } from '../../src/billing/tokenTracker.js';
import { GateDecision } from '../../src/billing/featureGate.js';

describe('SaaS Flow Integration', () => {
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

  describe('Signup', () => {
    it('should create a free-tier subscription', async () => {
      const result = await orchestrator.signup('user-001');

      expect(result.subscription).toBeDefined();
      expect(result.subscription.tier).toBe('free');
      expect(result.subscription.status).toBe('active');
      expect(result.welcomeFeatures).toContain('100 context units');
      expect(result.tokenBudget.maxTokensPerMonth).toBe(50_000);
    });

    it('should reject duplicate signups', async () => {
      await orchestrator.signup('user-002');
      await expect(orchestrator.signup('user-002')).rejects.toThrow(
        'already has an active subscription'
      );
    });

    it('should create a pro-tier subscription with trial', async () => {
      const result = await orchestrator.signup('user-003', { tier: 'pro', trialDays: 14 });

      expect(result.subscription.tier).toBe('pro');
      expect(result.subscription.status).toBe('trialing');
      expect(result.tokenBudget.maxTokensPerMonth).toBe(2_000_000);
    });
  });

  describe('Feature Gate', () => {
    it('should allow free-tier users to access basic features', async () => {
      await orchestrator.signup('user-gate-001');
      const result = orchestrator.checkFeatureAccess('user-gate-001', 'context.create');

      expect(result.decision).toBe(GateDecision.ALLOWED);
    });

    it('should deny free-tier users access to pro features', async () => {
      await orchestrator.signup('user-gate-002');
      const result = orchestrator.checkFeatureAccess('user-gate-002', 'agent.codeGeneration');

      expect(result.decision).toBe(GateDecision.TIER_UPGRADE_REQUIRED);
      expect(result.requiredTier).toBe('pro');
    });
  });

  describe('Upgrade', () => {
    it('should upgrade from free to pro with proration', async () => {
      await orchestrator.signup('user-upgrade-001');
      const result = await orchestrator.upgrade('user-upgrade-001', 'pro');

      expect(result.previousTier).toBe('free');
      expect(result.newTier).toBe('pro');
      expect(result.subscription.tier).toBe('pro');
      expect(result.unlockedFeatures.length).toBeGreaterThan(0);
    });

    it('should reject downgrade via upgrade path', async () => {
      await orchestrator.signup('user-upgrade-002', { tier: 'pro' });
      await expect(orchestrator.upgrade('user-upgrade-002', 'free')).rejects.toThrow(
        'use downgrade instead'
      );
    });
  });

  describe('Usage Reporting', () => {
    it('should generate a usage report with token data', async () => {
      await orchestrator.signup('user-report-001');

      // Record some usage
      const usageMeter = getUsageMeter();
      usageMeter.recordApiRequest('user-report-001', '/api/v1/ctx/package');
      usageMeter.recordAgentRun('user-report-001', 500);

      const report = orchestrator.getUsageReport('user-report-001');

      expect(report.userId).toBe('user-report-001');
      expect(report.tier).toBe('free');
      expect(report.usage.api_request).toBe(1);
      expect(report.usage.agent_run).toBe(1);
      expect(report.quotaStatus.length).toBeGreaterThan(0);
    });
  });

  describe('Revenue Analytics', () => {
    it('should generate a revenue snapshot after signups', async () => {
      await orchestrator.signup('rev-001', { tier: 'pro' });
      await orchestrator.signup('rev-002', { tier: 'team' });

      const snapshot = orchestrator.getRevenueSnapshot();

      expect(snapshot.totalRevenueCents).toBeGreaterThan(0);
      expect(snapshot.mrrCents).toBeGreaterThan(0);
    });
  });
});
