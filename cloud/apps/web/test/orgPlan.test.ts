import { describe, expect, it, vi } from 'vitest';
import { resolveOrgPlan } from '../src/lib/api/entitlements';

function createAdmin(billingRow: unknown | null) {
  return {
    from(table: string) {
      if (table !== 'billing_customers') throw new Error(`unexpected table: ${table}`);
      return {
        select() {
          return this;
        },
        eq() {
          return this;
        },
        async maybeSingle() {
          return { data: billingRow, error: null } as const;
        }
      };
    }
  };
}

describe('resolveOrgPlan', () => {
  it('treats active subscriptions as active', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-01T00:00:00.000Z'));

    const admin = createAdmin({
      plan: 'team',
      status: 'active',
      current_period_end: '2026-03-15T00:00:00.000Z'
    });
    const plan = await resolveOrgPlan(admin as any, 'org_1');
    expect(plan.planStatus).toBe('active');
    expect(plan.plan).toBe('team');

    vi.useRealTimers();
  });

  it('treats past_due as active within grace window', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-10T00:00:00.000Z'));

    const admin = createAdmin({
      plan: 'pro',
      status: 'past_due',
      current_period_end: '2026-03-08T00:00:00.000Z'
    });
    const plan = await resolveOrgPlan(admin as any, 'org_1');
    expect(plan.planStatus).toBe('active');
    expect(plan.plan).toBe('pro');

    vi.useRealTimers();
  });

  it('treats past_due as inactive after grace window', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-20T00:00:00.000Z'));

    const admin = createAdmin({
      plan: 'team',
      status: 'past_due',
      current_period_end: '2026-03-08T00:00:00.000Z'
    });
    const plan = await resolveOrgPlan(admin as any, 'org_1');
    expect(plan.planStatus).toBe('inactive');
    expect(plan.plan).toBe('free');

    vi.useRealTimers();
  });
});

