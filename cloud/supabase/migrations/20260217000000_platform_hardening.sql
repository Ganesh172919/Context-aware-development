-- ContextOS Cloud schema hardening (Phase A):
-- - plan entitlements (limits + feature flags)
-- - API rate limiting + usage metering counters
-- - audit log events
-- - Stripe webhook idempotency storage
-- - retention pruning helpers (bundles + metrics)

-- Updated-at trigger helper
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- Plan entitlements (single source of truth for limits + feature gating)
create table if not exists public.plan_entitlements (
  plan text primary key,
  projects_limit integer not null,
  bundle_retention_days integer not null,
  bundle_retention_max_versions integer not null,
  bundle_max_bytes integer not null,
  metrics_retention_days integer not null,
  metrics_max_bytes integer not null,
  api_rpm_limit integer not null,
  api_monthly_requests_limit integer not null,
  feature_automations boolean not null default false,
  feature_private_plugins boolean not null default false,
  feature_enterprise_sso boolean not null default false,
  feature_audit_export boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists plan_entitlements_set_updated_at on public.plan_entitlements;
create trigger plan_entitlements_set_updated_at
before update on public.plan_entitlements
for each row execute function public.set_updated_at();

insert into public.plan_entitlements (
  plan,
  projects_limit,
  bundle_retention_days,
  bundle_retention_max_versions,
  bundle_max_bytes,
  metrics_retention_days,
  metrics_max_bytes,
  api_rpm_limit,
  api_monthly_requests_limit,
  feature_automations,
  feature_private_plugins,
  feature_enterprise_sso,
  feature_audit_export
)
values
  -- Free: single project, small history, strict API limits
  ('free', 1, 30, 10, 10485760, 30, 1048576, 60, 10000, false, false, false, false),
  -- Pro: more projects, larger history, higher API limits
  ('pro', 3, 180, 200, 52428800, 180, 2097152, 600, 200000, true, true, false, true),
  -- Enterprise: effectively unlimited defaults (enforced by contract / overrides in future)
  ('enterprise', 1000, 3650, 5000, 524288000, 3650, 10485760, 6000, 5000000, true, true, true, true)
on conflict (plan) do nothing;

-- API rate limit counters (DB-backed, per-minute buckets)
create table if not exists public.api_rate_limit_counters (
  scope text not null,
  ts_bucket timestamptz not null,
  count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (scope, ts_bucket)
);

drop trigger if exists api_rate_limit_counters_set_updated_at on public.api_rate_limit_counters;
create trigger api_rate_limit_counters_set_updated_at
before update on public.api_rate_limit_counters
for each row execute function public.set_updated_at();

create or replace function public.check_and_increment_rate_limit(
  scope text,
  ts_bucket timestamptz,
  limit integer
)
returns table(allowed boolean, count integer)
language plpgsql
as $$
declare
  updated_count integer;
begin
  if limit <= 0 then
    return query select false, 0;
    return;
  end if;

  insert into public.api_rate_limit_counters(scope, ts_bucket, count)
  values (scope, ts_bucket, 1)
  on conflict (scope, ts_bucket) do update
    set count = public.api_rate_limit_counters.count + 1
    where public.api_rate_limit_counters.count < limit
  returning public.api_rate_limit_counters.count
  into updated_count;

  if updated_count is null then
    select public.api_rate_limit_counters.count
    into updated_count
    from public.api_rate_limit_counters
    where public.api_rate_limit_counters.scope = scope
      and public.api_rate_limit_counters.ts_bucket = ts_bucket;
    return query select false, coalesce(updated_count, limit);
    return;
  end if;

  return query select true, updated_count;
end;
$$;

-- Monthly API request counters (org-scoped, for usage caps / billing)
create table if not exists public.api_monthly_counters (
  org_id uuid not null references public.orgs(id) on delete cascade,
  month_bucket date not null,
  count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, month_bucket)
);

drop trigger if exists api_monthly_counters_set_updated_at on public.api_monthly_counters;
create trigger api_monthly_counters_set_updated_at
before update on public.api_monthly_counters
for each row execute function public.set_updated_at();

create or replace function public.check_and_increment_monthly_requests(
  org_id uuid,
  month_bucket date,
  limit integer
)
returns table(allowed boolean, count integer)
language plpgsql
as $$
declare
  updated_count integer;
begin
  if limit <= 0 then
    return query select false, 0;
    return;
  end if;

  insert into public.api_monthly_counters(org_id, month_bucket, count)
  values (org_id, month_bucket, 1)
  on conflict (org_id, month_bucket) do update
    set count = public.api_monthly_counters.count + 1
    where public.api_monthly_counters.count < limit
  returning public.api_monthly_counters.count
  into updated_count;

  if updated_count is null then
    select public.api_monthly_counters.count
    into updated_count
    from public.api_monthly_counters
    where public.api_monthly_counters.org_id = org_id
      and public.api_monthly_counters.month_bucket = month_bucket;
    return query select false, coalesce(updated_count, limit);
    return;
  end if;

  return query select true, updated_count;
end;
$$;

-- Hourly usage counters (high-level request metering)
create table if not exists public.usage_counters_hourly (
  org_id uuid not null references public.orgs(id) on delete cascade,
  api_key_id uuid not null references public.api_keys(id) on delete cascade,
  endpoint text not null,
  status_code integer not null,
  ts_bucket timestamptz not null,
  count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, api_key_id, endpoint, status_code, ts_bucket)
);

drop trigger if exists usage_counters_hourly_set_updated_at on public.usage_counters_hourly;
create trigger usage_counters_hourly_set_updated_at
before update on public.usage_counters_hourly
for each row execute function public.set_updated_at();

create or replace function public.increment_usage_counter_hourly(
  org_id uuid,
  api_key_id uuid,
  endpoint text,
  status_code integer,
  ts_bucket timestamptz,
  inc integer default 1
)
returns integer
language plpgsql
as $$
declare
  updated_count integer;
begin
  if inc is null or inc <= 0 then
    return 0;
  end if;

  insert into public.usage_counters_hourly(
    org_id,
    api_key_id,
    endpoint,
    status_code,
    ts_bucket,
    count
  )
  values (org_id, api_key_id, endpoint, status_code, ts_bucket, inc)
  on conflict (org_id, api_key_id, endpoint, status_code, ts_bucket)
  do update set count = public.usage_counters_hourly.count + inc
  returning public.usage_counters_hourly.count
  into updated_count;

  return coalesce(updated_count, 0);
end;
$$;

-- Audit log events (append-only; inserts via service role)
create table if not exists public.audit_log_events (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  actor_type text not null,
  actor_id text not null,
  action text not null,
  target_type text,
  target_id text,
  ip text,
  user_agent text,
  request_id text,
  details jsonb,
  created_at timestamptz not null default now()
);
create index if not exists audit_log_events_org_created_idx
on public.audit_log_events(org_id, created_at desc);

-- Stripe webhook idempotency / evidence
create table if not exists public.billing_events (
  event_id text primary key,
  type text not null,
  payload jsonb not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  processing_error text
);

-- Retention helpers
create or replace function public.prune_bundle_versions(
  project_id uuid,
  keep_last integer,
  keep_days integer
)
returns table(storage_path text)
language plpgsql
as $$
declare
  cutoff timestamptz;
begin
  cutoff := now() - make_interval(days => greatest(keep_days, 0));

  return query
  with ranked as (
    select
      b.id,
      b.storage_path,
      b.created_at,
      row_number() over (order by b.created_at desc) as rn
    from public.bundle_versions b
    where b.project_id = project_id
  ),
  to_delete as (
    select r.id, r.storage_path
    from ranked r
    where (keep_last is not null and keep_last > 0 and r.rn > keep_last)
      or (keep_days is not null and keep_days > 0 and r.created_at < cutoff)
  ),
  deleted as (
    delete from public.bundle_versions b
    using to_delete d
    where b.id = d.id
    returning d.storage_path
  )
  select d.storage_path from deleted d;
end;
$$;

create or replace function public.prune_product_metrics_snapshots(
  project_id uuid,
  keep_days integer
)
returns integer
language plpgsql
as $$
declare
  cutoff timestamptz;
  deleted_count integer;
begin
  cutoff := now() - make_interval(days => greatest(keep_days, 0));

  delete from public.product_metrics_snapshots p
  where p.project_id = project_id
    and keep_days is not null
    and keep_days > 0
    and p.captured_at < cutoff;

  get diagnostics deleted_count = row_count;
  return coalesce(deleted_count, 0);
end;
$$;

-- Row Level Security
alter table public.plan_entitlements enable row level security;
alter table public.api_rate_limit_counters enable row level security;
alter table public.api_monthly_counters enable row level security;
alter table public.usage_counters_hourly enable row level security;
alter table public.audit_log_events enable row level security;
alter table public.billing_events enable row level security;

-- plan_entitlements: authenticated users can read (for UI display); writes via service role
create policy plan_entitlements_select_authenticated
on public.plan_entitlements
for select
using (auth.uid() is not null);

-- api_monthly_counters: members can read their org usage
create policy api_monthly_counters_select_for_members
on public.api_monthly_counters
for select
using (exists (
  select 1 from public.memberships m
  where m.org_id = api_monthly_counters.org_id
    and m.user_id = auth.uid()
));

-- usage_counters_hourly: members can read their org usage
create policy usage_counters_hourly_select_for_members
on public.usage_counters_hourly
for select
using (exists (
  select 1 from public.memberships m
  where m.org_id = usage_counters_hourly.org_id
    and m.user_id = auth.uid()
));

-- audit_log_events: members can read their org audit logs
create policy audit_log_events_select_for_members
on public.audit_log_events
for select
using (exists (
  select 1 from public.memberships m
  where m.org_id = audit_log_events.org_id
    and m.user_id = auth.uid()
));
