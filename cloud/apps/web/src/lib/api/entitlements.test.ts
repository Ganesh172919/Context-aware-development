import { describe, expect, it } from 'vitest';
import { resolveEntitlements } from './entitlements';

describe('resolveEntitlements', () => {
  it('falls back to built-in defaults when DB row is missing', async () => {
    const admin = {
      from() {
        return {
          select() {
            return this;
          },
          eq() {
            return this;
          },
          maybeSingle: async () => ({ data: null, error: null })
        };
      }
    } as any;

    const entitlements = await resolveEntitlements(admin, '00000000-0000-0000-0000-000000000001', {
      plan: 'pro',
      planStatus: 'active'
    });

    expect(entitlements.plan).toBe('pro');
    expect(entitlements.planStatus).toBe('active');
    expect(entitlements.limits.projects).toBeGreaterThanOrEqual(1);
    expect(entitlements.limits.apiRpm).toBeGreaterThan(0);
  });
});
