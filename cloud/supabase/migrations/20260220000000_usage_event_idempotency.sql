-- ContextOS Cloud hardening:
-- - idempotent usage event ingestion support
-- - org-scoped unique idempotency keys for usage_events_v2

alter table public.usage_events_v2
  add column if not exists idempotency_key text;

create unique index if not exists usage_events_v2_org_idempotency_key_uniq
on public.usage_events_v2(org_id, idempotency_key)
where idempotency_key is not null;
