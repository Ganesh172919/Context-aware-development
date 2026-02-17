import type { SupabaseClient } from '@supabase/supabase-js';

export type AuditActorType = 'api_key' | 'user';

export type AuditEvent = {
  orgId: string;
  actor: { type: AuditActorType; id: string };
  action: string;
  target?: { type: string; id: string };
  ip?: string | null;
  userAgent?: string | null;
  requestId?: string;
  details?: Record<string, unknown>;
};

export async function writeAuditEvent(admin: SupabaseClient, event: AuditEvent): Promise<void> {
  try {
    await admin.from('audit_log_events').insert({
      org_id: event.orgId,
      actor_type: event.actor.type,
      actor_id: event.actor.id,
      action: event.action,
      target_type: event.target?.type ?? null,
      target_id: event.target?.id ?? null,
      ip: event.ip ?? null,
      user_agent: event.userAgent ?? null,
      request_id: event.requestId ?? null,
      details: event.details ?? null
    });
  } catch {
    // Best-effort; do not fail request on audit errors.
  }
}
