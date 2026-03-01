/**
 * SaaS Management CLI Commands.
 *
 * Provides CLI commands for managing the SaaS platform:
 *  - Subscription management (create, upgrade, status)
 *  - Usage reporting
 *  - Revenue analytics
 *  - Platform health checks
 *  - Tenant management
 *  - API key rotation
 */

import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('saas-commands');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface SaaSCommandContext {
  /** Emit output to stdout. */
  output: (data: string) => void;
  /** Emit JSON output. */
  outputJson: (data: unknown) => void;
  /** Report an error. */
  error: (message: string) => void;
  /** Whether JSON output mode is enabled. */
  jsonMode: boolean;
}

export interface CommandResult {
  success: boolean;
  message?: string;
  data?: unknown;
}

// ---------------------------------------------------------------------------
// Command handlers
// ---------------------------------------------------------------------------

/**
 * Display platform health status.
 */
export async function healthCommand(ctx: SaaSCommandContext): Promise<CommandResult> {
  try {
    const { getSaaSPlatform } = await import('../../integration/saasBootstrap.js');
    const platform = getSaaSPlatform();
    const health = platform.healthCheck();

    if (ctx.jsonMode) {
      ctx.outputJson(health);
    } else {
      ctx.output(`Platform Status: ${health.status.toUpperCase()}`);
      ctx.output(`Uptime: ${health.uptime.toFixed(0)}s`);
      ctx.output('');
      for (const [name, comp] of Object.entries(health.components)) {
        const icon = comp.status === 'up' ? '✅' : comp.status === 'degraded' ? '⚠️' : '❌';
        ctx.output(`  ${icon} ${name}: ${comp.status}${comp.message ? ` — ${comp.message}` : ''}`);
      }
    }

    return { success: true, data: health };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    ctx.error(`Health check failed: ${msg}`);
    return { success: false, message: msg };
  }
}

/**
 * Display subscription status for a user.
 */
export async function subscriptionStatusCommand(
  ctx: SaaSCommandContext,
  userId: string,
): Promise<CommandResult> {
  try {
    const { getBillingOrchestrator } = await import('../../billing/billingOrchestrator.js');
    const orchestrator = getBillingOrchestrator();
    const report = orchestrator.getUsageReport(userId);

    if (ctx.jsonMode) {
      ctx.outputJson(report);
    } else {
      ctx.output(`User: ${report.userId}`);
      ctx.output(`Tier: ${report.tier.toUpperCase()}`);
      ctx.output(`Period: ${report.period}`);
      ctx.output('');
      ctx.output('Usage:');
      for (const [type, count] of Object.entries(report.usage)) {
        if (count > 0) ctx.output(`  ${type}: ${count}`);
      }
      ctx.output('');
      ctx.output('Token Budget:');
      ctx.output(`  Consumed: ${report.tokens.totalTokens} tokens`);
      ctx.output(`  Cost: $${(report.tokens.totalCostCents / 100).toFixed(2)}`);
      ctx.output(`  Budget Used: ${report.tokens.budgetPercent.toFixed(1)}%`);
      ctx.output(`  Within Budget: ${report.tokens.withinBudget ? 'Yes' : 'No'}`);
      ctx.output('');
      ctx.output('Quotas:');
      for (const quota of report.quotaStatus) {
        const bar = makeProgressBar(quota.percentUsed);
        ctx.output(`  ${quota.resource}: ${quota.used}/${quota.limit < 0 ? '∞' : quota.limit} ${bar}`);
      }
    }

    return { success: true, data: report };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    ctx.error(`Subscription status failed: ${msg}`);
    return { success: false, message: msg };
  }
}

/**
 * Display revenue analytics.
 */
export async function revenueCommand(
  ctx: SaaSCommandContext,
  period?: string,
): Promise<CommandResult> {
  try {
    const { getBillingOrchestrator } = await import('../../billing/billingOrchestrator.js');
    const orchestrator = getBillingOrchestrator();
    const snapshot = orchestrator.getRevenueSnapshot(period);

    if (ctx.jsonMode) {
      ctx.outputJson(snapshot);
    } else {
      ctx.output(`Revenue Report — ${snapshot.period}`);
      ctx.output('═'.repeat(40));
      ctx.output(`  Total Revenue: $${(snapshot.totalRevenueCents / 100).toFixed(2)}`);
      ctx.output(`  MRR: $${(snapshot.mrrCents / 100).toFixed(2)}`);
      ctx.output(`  ARR: $${((snapshot.mrrCents * 12) / 100).toFixed(2)}`);
      ctx.output(`  ARPU: $${(snapshot.avgRevenuePerUserCents / 100).toFixed(2)}`);
      ctx.output(`  Churn Rate: ${(snapshot.churnRate * 100).toFixed(1)}%`);
      ctx.output('');
      ctx.output('Subscribers by Tier:');
      for (const [tier, count] of Object.entries(snapshot.subscribersByTier)) {
        if (count > 0) ctx.output(`  ${tier}: ${count}`);
      }
    }

    return { success: true, data: snapshot };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    ctx.error(`Revenue report failed: ${msg}`);
    return { success: false, message: msg };
  }
}

/**
 * Create a new user subscription.
 */
export async function signupCommand(
  ctx: SaaSCommandContext,
  userId: string,
  tier?: string,
): Promise<CommandResult> {
  try {
    const { getBillingOrchestrator } = await import('../../billing/billingOrchestrator.js');
    const orchestrator = getBillingOrchestrator();
    const result = await orchestrator.signup(userId, {
      tier: (tier ?? 'free') as 'free' | 'pro' | 'team' | 'enterprise',
    });

    if (ctx.jsonMode) {
      ctx.outputJson(result);
    } else {
      ctx.output(`✅ User ${userId} signed up successfully!`);
      ctx.output(`  Tier: ${result.subscription.tier}`);
      ctx.output(`  Status: ${result.subscription.status}`);
      ctx.output(`  API Key: ${result.apiKeyHint}`);
      ctx.output('');
      ctx.output('Welcome Features:');
      for (const feature of result.welcomeFeatures) {
        ctx.output(`  • ${feature}`);
      }
    }

    return { success: true, data: result };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    ctx.error(`Signup failed: ${msg}`);
    return { success: false, message: msg };
  }
}

/**
 * Upgrade a user subscription.
 */
export async function upgradeCommand(
  ctx: SaaSCommandContext,
  userId: string,
  newTier: string,
): Promise<CommandResult> {
  try {
    const { getBillingOrchestrator } = await import('../../billing/billingOrchestrator.js');
    const orchestrator = getBillingOrchestrator();
    const result = await orchestrator.upgrade(
      userId,
      newTier as 'free' | 'pro' | 'team' | 'enterprise',
    );

    if (ctx.jsonMode) {
      ctx.outputJson(result);
    } else {
      ctx.output(`✅ Subscription upgraded!`);
      ctx.output(`  ${result.previousTier} → ${result.newTier}`);
      ctx.output(`  Proration Credit: $${(result.prorationCreditCents / 100).toFixed(2)}`);
      ctx.output(`  Proration Charge: $${(result.prorationChargeCents / 100).toFixed(2)}`);
      ctx.output(`  Net Charge: $${(result.netChargeCents / 100).toFixed(2)}`);
      ctx.output('');
      ctx.output('Newly Unlocked:');
      for (const feature of result.unlockedFeatures) {
        ctx.output(`  🔓 ${feature}`);
      }
    }

    return { success: true, data: result };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    ctx.error(`Upgrade failed: ${msg}`);
    return { success: false, message: msg };
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeProgressBar(percent: number): string {
  const width = 20;
  const filled = Math.round((Math.min(100, percent) / 100) * width);
  const empty = width - filled;
  const bar = '█'.repeat(filled) + '░'.repeat(empty);
  return `[${bar}] ${percent}%`;
}

// ---------------------------------------------------------------------------
// Command registry (for CLI integration)
// ---------------------------------------------------------------------------

export interface SaaSCommand {
  name: string;
  description: string;
  args?: string;
  handler: (ctx: SaaSCommandContext, ...args: string[]) => Promise<CommandResult>;
}

export const SAAS_COMMANDS: SaaSCommand[] = [
  {
    name: 'health',
    description: 'Check platform health status',
    handler: (ctx) => healthCommand(ctx),
  },
  {
    name: 'subscription',
    description: 'Check subscription status for a user',
    args: '<userId>',
    handler: (ctx, userId) => subscriptionStatusCommand(ctx, userId!),
  },
  {
    name: 'revenue',
    description: 'Display revenue analytics',
    args: '[period]',
    handler: (ctx, period) => revenueCommand(ctx, period),
  },
  {
    name: 'signup',
    description: 'Create a new user subscription',
    args: '<userId> [tier]',
    handler: (ctx, userId, tier) => signupCommand(ctx, userId!, tier),
  },
  {
    name: 'upgrade',
    description: 'Upgrade a user subscription tier',
    args: '<userId> <newTier>',
    handler: (ctx, userId, newTier) => upgradeCommand(ctx, userId!, newTier!),
  },
];
