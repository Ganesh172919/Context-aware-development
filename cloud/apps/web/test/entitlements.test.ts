import { describe, expect, it } from 'vitest';
import { resolveEntitlements } from '../src/lib/api/entitlements';

function createAdmin(entitlementsRow: unknown | null) {
  return {
    from(table: string) {
      if (table !== 'plan_entitlements') throw new Error(`unexpected table: ${table}`);
      return {
        select() {
          return this;
        },
        eq() {
          return this;
        },
        async maybeSingle() {
          return { data: entitlementsRow, error: null } as const;
        }
      };
    }
  };
}

describe('resolveEntitlements', () => {
  it('uses fallback entitlements when table is empty', async () => {
    const admin = createAdmin(null);
    const entitlements = await resolveEntitlements(admin as any, 'org_1', {
      plan: 'pro',
      planStatus: 'active'
    });

    expect(entitlements.plan).toBe('pro');
    expect(entitlements.planStatus).toBe('active');
    expect(entitlements.limits.apiRpm).toBe(600);
    expect(entitlements.features.privatePlugins).toBe(true);
    expect(entitlements.features.agentRuns).toBe(true);
    expect(entitlements.limits.agentRunsMonthly).toBeGreaterThan(0);
  });

  it('uses free entitlements when plan is inactive', async () => {
    const admin = createAdmin(null);
    const entitlements = await resolveEntitlements(admin as any, 'org_1', {
      plan: 'enterprise',
      planStatus: 'inactive'
    });

    expect(entitlements.plan).toBe('enterprise');
    expect(entitlements.planStatus).toBe('inactive');
    expect(entitlements.limits.apiMonthlyRequests).toBe(10_000);
    expect(entitlements.features.enterpriseSso).toBe(false);
    expect(entitlements.features.agentRuns).toBe(false);
  });

  it('supports team fallback entitlements with v2 limits', async () => {
    const admin = createAdmin(null);
    const entitlements = await resolveEntitlements(admin as any, 'org_1', {
      plan: 'team',
      planStatus: 'active'
    });

    expect(entitlements.plan).toBe('team');
    expect(entitlements.planStatus).toBe('active');
    expect(entitlements.limits.projects).toBeGreaterThanOrEqual(5);
    expect(entitlements.limits.tokenInputMonthly).toBeGreaterThan(0);
    expect(entitlements.features.publicPlugins).toBe(true);
    expect(entitlements.features.recommendations).toBe(true);
  });
});
