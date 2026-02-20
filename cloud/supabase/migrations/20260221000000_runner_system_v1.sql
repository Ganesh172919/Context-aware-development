-- ContextOS Cloud runner system v1:
-- - runner registration + token auth
-- - run assignment queue for external runners
-- - run artifacts pointers for evidence payloads

-- Runner registry.
create table if not exists public.runners (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  project_id uuid references public.projects(id) on delete cascade,
  name text not null,
  status text not null default 'active',
  capabilities jsonb not null default '{}'::jsonb,
  last_heartbeat_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint runners_status_check check (status in ('active', 'inactive', 'deprecated'))
);

create index if not exists runners_org_project_idx
on public.runners(org_id, project_id);
create index if not exists runners_org_heartbeat_idx
on public.runners(org_id, last_heartbeat_at desc);

drop trigger if exists runners_set_updated_at on public.runners;
create trigger runners_set_updated_at
before update on public.runners
for each row execute function public.set_updated_at();

-- Runner auth tokens (hashed, bearer).
create table if not exists public.runner_tokens (
  id uuid primary key default gen_random_uuid(),
  runner_id uuid not null references public.runners(id) on delete cascade,
  token_prefix text not null,
  hashed_token text not null,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  unique (hashed_token),
  constraint runner_tokens_status_check check (status in ('active', 'revoked'))
);

create index if not exists runner_tokens_runner_id_idx
on public.runner_tokens(runner_id);

-- Run assignments (runner-visible queue).
create table if not exists public.run_assignments (
  id bigserial primary key,
  org_id uuid not null references public.orgs(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  run_id uuid not null references public.agent_runs(id) on delete cascade,
  runner_id uuid references public.runners(id) on delete set null,
  status text not null default 'queued',
  attempt integer not null default 1,
  payload jsonb not null default '{}'::jsonb,
  assigned_at timestamptz not null default now(),
  claimed_at timestamptz,
  completed_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (run_id, attempt),
  constraint run_assignments_status_check
    check (status in ('queued', 'claimed', 'completed', 'failed', 'canceled')),
  constraint run_assignments_attempt_check
    check (attempt >= 1)
);

create index if not exists run_assignments_status_assigned_idx
on public.run_assignments(status, assigned_at asc, id asc);
create index if not exists run_assignments_org_project_status_idx
on public.run_assignments(org_id, project_id, status, assigned_at asc, id asc);
create index if not exists run_assignments_runner_status_idx
on public.run_assignments(runner_id, status, assigned_at asc, id asc);

drop trigger if exists run_assignments_set_updated_at on public.run_assignments;
create trigger run_assignments_set_updated_at
before update on public.run_assignments
for each row execute function public.set_updated_at();

-- Run artifacts metadata (stored in storage; DB stores pointers + hashes).
create table if not exists public.run_artifacts (
  id bigserial primary key,
  org_id uuid not null references public.orgs(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  run_id uuid not null references public.agent_runs(id) on delete cascade,
  attempt integer not null default 1,
  kind text not null,
  storage_path text not null,
  sha256 text not null,
  size_bytes integer not null,
  created_at timestamptz not null default now(),
  unique (run_id, attempt, kind),
  constraint run_artifacts_attempt_check check (attempt >= 1)
);

create index if not exists run_artifacts_run_attempt_idx
on public.run_artifacts(run_id, attempt, created_at desc);

-- Storage bucket for runner evidence artifacts (private).
insert into storage.buckets (id, name, public)
values ('run-artifacts', 'run-artifacts', false)
on conflict (id) do nothing;

-- Atomic claim helper (runner -> queued assignments).
create or replace function public.claim_run_assignments(
  p_runner_id uuid,
  p_limit integer default 10
)
returns setof public.run_assignments
language plpgsql
as $$
declare
  runner_org_id uuid;
  runner_project_id uuid;
begin
  select r.org_id, r.project_id
  into runner_org_id, runner_project_id
  from public.runners r
  where r.id = p_runner_id
    and r.status = 'active'
  limit 1;

  if runner_org_id is null then
    return;
  end if;

  return query
  with candidates as (
    select a.id
    from public.run_assignments a
    where a.org_id = runner_org_id
      and a.status = 'queued'
      and (
        runner_project_id is null
        or a.project_id = runner_project_id
      )
    order by a.assigned_at asc, a.id asc
    limit greatest(coalesce(p_limit, 1), 1)
    for update of a skip locked
  ),
  claimed as (
    update public.run_assignments a
    set
      status = 'claimed',
      runner_id = p_runner_id,
      claimed_at = now(),
      updated_at = now()
    from candidates c
    where a.id = c.id
    returning a.*
  )
  select * from claimed;
end;
$$;

-- RLS and read policies.
alter table public.runners enable row level security;
alter table public.runner_tokens enable row level security;
alter table public.run_assignments enable row level security;
alter table public.run_artifacts enable row level security;

create policy runners_select_for_members
on public.runners
for select
using (exists (
  select 1 from public.memberships m
  where m.org_id = runners.org_id
    and m.user_id = auth.uid()
));

create policy runner_tokens_select_for_members
on public.runner_tokens
for select
using (exists (
  select 1
  from public.runners r
  join public.memberships m on m.org_id = r.org_id
  where r.id = runner_tokens.runner_id
    and m.user_id = auth.uid()
));

create policy run_assignments_select_for_members
on public.run_assignments
for select
using (exists (
  select 1 from public.memberships m
  where m.org_id = run_assignments.org_id
    and m.user_id = auth.uid()
));

create policy run_artifacts_select_for_members
on public.run_artifacts
for select
using (exists (
  select 1 from public.memberships m
  where m.org_id = run_artifacts.org_id
    and m.user_id = auth.uid()
));

