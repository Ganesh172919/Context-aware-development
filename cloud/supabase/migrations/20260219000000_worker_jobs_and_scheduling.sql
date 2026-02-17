-- ContextOS Cloud worker substrate:
-- - queue-backed background jobs with claim/lease semantics
-- - usage overage alert event ledger
-- - billing dunning event ledger

create table if not exists public.worker_jobs (
  id bigserial primary key,
  org_id uuid references public.orgs(id) on delete cascade,
  kind text not null,
  status text not null default 'queued',
  priority integer not null default 100,
  available_at timestamptz not null default now(),
  attempts integer not null default 0,
  max_attempts integer not null default 3,
  payload jsonb not null default '{}'::jsonb,
  dedupe_key text,
  locked_by text,
  locked_at timestamptz,
  completed_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint worker_jobs_status_check
    check (status in ('queued', 'running', 'retryable', 'completed', 'dead_letter', 'canceled')),
  constraint worker_jobs_attempts_check
    check (attempts >= 0 and max_attempts > 0)
);

create index if not exists worker_jobs_status_available_idx
on public.worker_jobs(status, available_at asc, priority desc, id asc);
create index if not exists worker_jobs_kind_status_available_idx
on public.worker_jobs(kind, status, available_at asc, priority desc, id asc);
create index if not exists worker_jobs_org_created_idx
on public.worker_jobs(org_id, created_at desc);
create index if not exists worker_jobs_dedupe_idx
on public.worker_jobs(kind, dedupe_key);

drop trigger if exists worker_jobs_set_updated_at on public.worker_jobs;
create trigger worker_jobs_set_updated_at
before update on public.worker_jobs
for each row execute function public.set_updated_at();

create or replace function public.enqueue_worker_job(
  p_org_id uuid,
  p_kind text,
  p_payload jsonb default '{}'::jsonb,
  p_priority integer default 100,
  p_available_at timestamptz default now(),
  p_max_attempts integer default 3,
  p_dedupe_key text default null
)
returns bigint
language plpgsql
as $$
declare
  existing_id bigint;
  inserted_id bigint;
begin
  if p_kind is null or length(trim(p_kind)) = 0 then
    raise exception 'p_kind is required';
  end if;

  if p_dedupe_key is not null then
    select j.id
    into existing_id
    from public.worker_jobs j
    where j.kind = p_kind
      and j.dedupe_key = p_dedupe_key
      and j.status in ('queued', 'running', 'retryable')
    order by j.id desc
    limit 1;

    if existing_id is not null then
      return existing_id;
    end if;
  end if;

  insert into public.worker_jobs (
    org_id,
    kind,
    status,
    priority,
    available_at,
    attempts,
    max_attempts,
    payload,
    dedupe_key
  )
  values (
    p_org_id,
    p_kind,
    'queued',
    greatest(coalesce(p_priority, 100), 0),
    coalesce(p_available_at, now()),
    0,
    greatest(coalesce(p_max_attempts, 3), 1),
    coalesce(p_payload, '{}'::jsonb),
    p_dedupe_key
  )
  returning id into inserted_id;

  return inserted_id;
end;
$$;

create or replace function public.claim_worker_jobs(
  p_kinds text[] default null,
  p_limit integer default 10,
  p_worker_id text default 'worker'
)
returns setof public.worker_jobs
language plpgsql
as $$
begin
  return query
  with candidates as (
    select j.id
    from public.worker_jobs j
    where j.status in ('queued', 'retryable')
      and j.available_at <= now()
      and (
        p_kinds is null
        or array_length(p_kinds, 1) is null
        or j.kind = any(p_kinds)
      )
    order by j.priority desc, j.available_at asc, j.id asc
    limit greatest(coalesce(p_limit, 1), 1)
    for update of j skip locked
  ),
  claimed as (
    update public.worker_jobs j
    set
      status = 'running',
      attempts = j.attempts + 1,
      locked_at = now(),
      locked_by = coalesce(p_worker_id, 'worker'),
      updated_at = now()
    from candidates c
    where j.id = c.id
    returning j.*
  )
  select * from claimed;
end;
$$;

create table if not exists public.usage_alert_events (
  id bigserial primary key,
  event_key text not null unique,
  org_id uuid not null references public.orgs(id) on delete cascade,
  month_bucket date not null,
  threshold_pct integer not null,
  usage_count bigint not null,
  quota_limit bigint not null,
  usage_pct numeric(10, 2) not null,
  channel text not null default 'in_app',
  created_at timestamptz not null default now(),
  constraint usage_alert_threshold_check
    check (threshold_pct in (70, 85, 100))
);

create index if not exists usage_alert_events_org_month_idx
on public.usage_alert_events(org_id, month_bucket desc, created_at desc);

create table if not exists public.billing_dunning_events (
  id bigserial primary key,
  event_key text not null unique,
  org_id uuid not null references public.orgs(id) on delete cascade,
  event_type text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint billing_dunning_event_type_check
    check (event_type in ('grace_started', 'reminder_sent', 'suspended'))
);

create index if not exists billing_dunning_events_org_created_idx
on public.billing_dunning_events(org_id, created_at desc);

alter table public.worker_jobs enable row level security;
alter table public.usage_alert_events enable row level security;
alter table public.billing_dunning_events enable row level security;

create policy worker_jobs_select_for_members
on public.worker_jobs
for select
using (
  org_id is not null
  and exists (
    select 1 from public.memberships m
    where m.org_id = worker_jobs.org_id
      and m.user_id = auth.uid()
  )
);

create policy usage_alert_events_select_for_members
on public.usage_alert_events
for select
using (exists (
  select 1 from public.memberships m
  where m.org_id = usage_alert_events.org_id
    and m.user_id = auth.uid()
));

create policy billing_dunning_events_select_for_members
on public.billing_dunning_events
for select
using (exists (
  select 1 from public.memberships m
  where m.org_id = billing_dunning_events.org_id
    and m.user_id = auth.uid()
));
