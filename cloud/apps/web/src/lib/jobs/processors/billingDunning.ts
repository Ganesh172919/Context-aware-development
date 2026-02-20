import type { SupabaseClient } from '@supabase/supabase-js';
import { writeAuditEvent } from '@/lib/api/audit';

type BillingRow = {
  org_id: string;
  plan: string;
  status: string;
  current_period_end: string | null;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const GRACE_PERIOD_DAYS = 7;

async function insertDunningEvent(
  admin: SupabaseClient,
  options: {
    orgId: string;
    eventType: 'grace_started' | 'reminder_sent' | 'suspended';
    periodEndIso: string;
    overdueDays: number;
    plan: string;
  }
): Promise<boolean> {
  const period = options.periodEndIso.slice(0, 10);
  const eventKey = `${options.orgId}:${period}:${options.eventType}`;
  const insert = await admin.from('billing_dunning_events').insert({
    event_key: eventKey,
    org_id: options.orgId,
    event_type: options.eventType,
    details: {
      period_end: options.periodEndIso,
      overdue_days: options.overdueDays,
      plan_at_event: options.plan
    }
  });
  if (insert.error && insert.error.code === '23505') return false;
  if (insert.error) throw new Error(insert.error.message);
  return true;
}

export async function processBillingDunningScanJob(
  admin: SupabaseClient,
  now: Date
): Promise<{ scannedOrgs: number; transitions: number; newEvents: number }> {
  const { data, error } = await admin
    .from('billing_customers')
    .select('org_id,plan,status,current_period_end')
    .in('status', ['active', 'past_due']);
  if (error) throw new Error(error.message);

  const rows = (data ?? []) as unknown as BillingRow[];
  let transitions = 0;
  let newEvents = 0;

  for (const row of rows) {
    if (!row.current_period_end) continue;
    const periodEnd = new Date(row.current_period_end);
    if (!Number.isFinite(periodEnd.valueOf())) continue;

    const overdueDays = Math.floor((now.getTime() - periodEnd.getTime()) / DAY_MS);
    if (overdueDays < 0) continue;

    if (overdueDays >= GRACE_PERIOD_DAYS) {
      const { error: downgradeError } = await admin
        .from('billing_customers')
        .update({
          plan: 'free',
          status: 'inactive',
          updated_at: now.toISOString()
        })
        .eq('org_id', row.org_id)
        .in('status', ['active', 'past_due']);
      if (downgradeError) throw new Error(downgradeError.message);
      transitions += 1;

      if (
        await insertDunningEvent(admin, {
          orgId: row.org_id,
          eventType: 'suspended',
          periodEndIso: row.current_period_end,
          overdueDays,
          plan: row.plan
        })
      ) {
        newEvents += 1;
        await writeAuditEvent(admin, {
          orgId: row.org_id,
          actor: { type: 'user', id: 'system.worker' },
          action: 'billing.dunning.suspended',
          target: {
            type: 'billing_dunning_event',
            id: `${row.org_id}:${periodEnd.toISOString().slice(0, 10)}:suspended`
          },
          details: {
            overdue_days: overdueDays,
            previous_plan: row.plan
          }
        });
      }
      continue;
    }

    const { error: pastDueError } = await admin
      .from('billing_customers')
      .update({
        status: 'past_due',
        updated_at: now.toISOString()
      })
      .eq('org_id', row.org_id)
      .eq('status', 'active');
    if (pastDueError) throw new Error(pastDueError.message);

    if (
      await insertDunningEvent(admin, {
        orgId: row.org_id,
        eventType: 'grace_started',
        periodEndIso: row.current_period_end,
        overdueDays,
        plan: row.plan
      })
    ) {
      newEvents += 1;
      await writeAuditEvent(admin, {
        orgId: row.org_id,
        actor: { type: 'user', id: 'system.worker' },
        action: 'billing.dunning.grace_started',
        target: {
          type: 'billing_dunning_event',
          id: `${row.org_id}:${periodEnd.toISOString().slice(0, 10)}:grace_started`
        },
        details: {
          overdue_days: overdueDays,
          plan: row.plan
        }
      });
    }

    if (overdueDays >= 3) {
      if (
        await insertDunningEvent(admin, {
          orgId: row.org_id,
          eventType: 'reminder_sent',
          periodEndIso: row.current_period_end,
          overdueDays,
          plan: row.plan
        })
      ) {
        newEvents += 1;
        await writeAuditEvent(admin, {
          orgId: row.org_id,
          actor: { type: 'user', id: 'system.worker' },
          action: 'billing.dunning.reminder_sent',
          target: {
            type: 'billing_dunning_event',
            id: `${row.org_id}:${periodEnd.toISOString().slice(0, 10)}:reminder_sent`
          },
          details: {
            overdue_days: overdueDays,
            plan: row.plan
          }
        });
      }
    }
  }

  return { scannedOrgs: rows.length, transitions, newEvents };
}
