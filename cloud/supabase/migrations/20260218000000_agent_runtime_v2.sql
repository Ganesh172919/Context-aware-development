-- ContextOS Cloud platform v2:
-- - autonomous agent run state
-- - usage metering v2 dimensions
-- - billing usage ledger increments
-- - plugin registry + install telemetry
-- - expanded plan entitlements (team tier + v2 limits/features)

-- Extend plan entitlements with v2 limits/features.
alter table public.plan_entitlements
  add column if not exists agent_runs_monthly_limit integer not null default 0,
  add column if not exists token_input_monthly_limit bigint not null default 0,
  add column if not exists token_output_monthly_limit bigint not null default 0,
  add column if not exists plugin_publish_monthly_limit integer not null default 0,
  add column if not exists feature_public_plugins boolean not null default false,
  add column if not exists feature_agent_runs boolean not null default false,
  add column if not exists feature_recommendations boolean not null default false;

-- Ensure the team tier exists.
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
  feature_audit_export,
  agent_runs_monthly_limit,
  token_input_monthly_limit,
  token_output_monthly_limit,
  plugin_publish_monthly_limit,
  feature_public_plugins,
  feature_agent_runs,
  feature_recommendations
)
values (
  'team',
  10,
  365,
  1000,
  104857600,
  365,
  5242880,
  2000,
  750000,
  true,
  true,
  false,
  true,
  2500,
  50000000,
  15000000,
  50,
  true,
  true,
  true
)
on conflict (plan) do nothing;

-- Backfill v2 limits/features for existing plans.
update public.plan_entitlements
set
  agent_runs_monthly_limit = case
    when plan = 'free' then 25
    when plan = 'pro' then 1000
    when plan = 'team' then 2500
    when plan = 'enterprise' then 25000
    else agent_runs_monthly_limit
  end,
  token_input_monthly_limit = case
    when plan = 'free' then 1000000
    when plan = 'pro' then 20000000
    when plan = 'team' then 50000000
    when plan = 'enterprise' then 250000000
    else token_input_monthly_limit
  end,
  token_output_monthly_limit = case
    when plan = 'free' then 300000
    when plan = 'pro' then 6000000
    when plan = 'team' then 15000000
    when plan = 'enterprise' then 75000000
    else token_output_monthly_limit
  end,
  plugin_publish_monthly_limit = case
    when plan = 'free' then 1
    when plan = 'pro' then 20
    when plan = 'team' then 50
    when plan = 'enterprise' then 500
    else plugin_publish_monthly_limit
  end,
  feature_public_plugins = case
    when plan in ('pro', 'team', 'enterprise') then true
    else false
  end,
  feature_agent_runs = case
    when plan in ('pro', 'team', 'enterprise') then true
    else false
  end,
  feature_recommendations = case
    when plan in ('pro', 'team', 'enterprise') then true
    else false
  end,
  updated_at = now();

-- Agent run lifecycle state.
create table if not exists public.agent_runs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  requirement text not null,
  status text not null default 'queued',
  model_provider text not null,
  model_name text not null,
  model_preference text not null default 'balanced',
  plan jsonb not null,
  result jsonb,
  error text,
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  constraint agent_runs_status_check
    check (status in ('queued', 'running', 'completed', 'failed', 'canceled'))
);

create index if not exists agent_runs_org_created_idx
on public.agent_runs(org_id, created_at desc);
create index if not exists agent_runs_project_created_idx
on public.agent_runs(project_id, created_at desc);
create index if not exists agent_runs_status_created_idx
on public.agent_runs(status, created_at desc);

drop trigger if exists agent_runs_set_updated_at on public.agent_runs;
create trigger agent_runs_set_updated_at
before update on public.agent_runs
for each row execute function public.set_updated_at();

create table if not exists public.agent_run_tasks (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.agent_runs(id) on delete cascade,
  task_order integer not null,
  phase text not null,
  title text not null,
  details jsonb not null default '{}'::jsonb,
  status text not null default 'queued',
  output jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  unique (run_id, task_order),
  constraint agent_run_tasks_status_check
    check (status in ('queued', 'running', 'completed', 'failed', 'skipped'))
);

create index if not exists agent_run_tasks_run_order_idx
on public.agent_run_tasks(run_id, task_order asc);

drop trigger if exists agent_run_tasks_set_updated_at on public.agent_run_tasks;
create trigger agent_run_tasks_set_updated_at
before update on public.agent_run_tasks
for each row execute function public.set_updated_at();

-- Usage metering v2 (requests + model/token/compute/storage/plugin dimensions).
create table if not exists public.usage_events_v2 (
  id bigserial primary key,
  org_id uuid not null references public.orgs(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  api_key_id uuid references public.api_keys(id) on delete set null,
  endpoint text not null,
  status_code integer not null,
  request_count integer not null default 1,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  compute_millis bigint not null default 0,
  storage_bytes bigint not null default 0,
  plugin_executions integer not null default 0,
  metadata jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists usage_events_v2_org_occurred_idx
on public.usage_events_v2(org_id, occurred_at desc);
create index if not exists usage_events_v2_project_occurred_idx
on public.usage_events_v2(project_id, occurred_at desc);
create index if not exists usage_events_v2_endpoint_idx
on public.usage_events_v2(org_id, endpoint, occurred_at desc);

-- Monthly billing-ready usage ledger.
create table if not exists public.billing_usage_ledger (
  id bigserial primary key,
  org_id uuid not null references public.orgs(id) on delete cascade,
  month_bucket date not null,
  metric text not null,
  quantity bigint not null default 0,
  unit_cost_micros bigint not null default 0,
  amount_cents bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, month_bucket, metric)
);

create index if not exists billing_usage_ledger_org_month_idx
on public.billing_usage_ledger(org_id, month_bucket desc);

drop trigger if exists billing_usage_ledger_set_updated_at on public.billing_usage_ledger;
create trigger billing_usage_ledger_set_updated_at
before update on public.billing_usage_ledger
for each row execute function public.set_updated_at();

create or replace function public.increment_billing_usage_ledger(
  p_org_id uuid,
  p_month_bucket date,
  p_metric text,
  p_quantity bigint,
  p_unit_cost_micros bigint
)
returns table(updated_quantity bigint, updated_amount_cents bigint)
language plpgsql
as $$
declare
  normalized_qty bigint;
  normalized_cost bigint;
  updated_qty bigint;
  updated_amount bigint;
begin
  normalized_qty := greatest(coalesce(p_quantity, 0), 0);
  normalized_cost := greatest(coalesce(p_unit_cost_micros, 0), 0);

  if normalized_qty = 0 then
    return query
      select
        l.quantity,
        l.amount_cents
      from public.billing_usage_ledger l
      where l.org_id = p_org_id
        and l.month_bucket = p_month_bucket
        and l.metric = p_metric;
    return;
  end if;

  insert into public.billing_usage_ledger (
    org_id,
    month_bucket,
    metric,
    quantity,
    unit_cost_micros,
    amount_cents
  )
  values (
    p_org_id,
    p_month_bucket,
    p_metric,
    normalized_qty,
    normalized_cost,
    ((normalized_qty * normalized_cost) / 1000000)::bigint
  )
  on conflict (org_id, month_bucket, metric)
  do update set
    quantity = public.billing_usage_ledger.quantity + normalized_qty,
    unit_cost_micros = normalized_cost,
    amount_cents =
      public.billing_usage_ledger.amount_cents +
      (((normalized_qty * normalized_cost) / 1000000)::bigint)
  returning
    public.billing_usage_ledger.quantity,
    public.billing_usage_ledger.amount_cents
  into updated_qty, updated_amount;

  return query select coalesce(updated_qty, 0), coalesce(updated_amount, 0);
end;
$$;

-- Plugin registry + install telemetry.
create table if not exists public.plugins (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  name text not null,
  version text not null,
  visibility text not null default 'private',
  description text not null default '',
  manifest jsonb not null default '{}'::jsonb,
  status text not null default 'active',
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint plugins_visibility_check check (visibility in ('private', 'public')),
  constraint plugins_status_check check (status in ('active', 'deprecated'))
);

create unique index if not exists plugins_scope_name_version_uniq
on public.plugins(org_id, lower(name), version);
create index if not exists plugins_org_created_idx
on public.plugins(org_id, created_at desc);
create index if not exists plugins_visibility_idx
on public.plugins(visibility, created_at desc);

drop trigger if exists plugins_set_updated_at on public.plugins;
create trigger plugins_set_updated_at
before update on public.plugins
for each row execute function public.set_updated_at();

create table if not exists public.plugin_installs (
  id bigserial primary key,
  org_id uuid not null references public.orgs(id) on delete cascade,
  plugin_id uuid not null references public.plugins(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  installed_by_api_key_id uuid references public.api_keys(id) on delete set null,
  installed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (org_id, plugin_id, project_id)
);

create index if not exists plugin_installs_org_installed_idx
on public.plugin_installs(org_id, installed_at desc);
create index if not exists plugin_installs_plugin_installed_idx
on public.plugin_installs(plugin_id, installed_at desc);

-- RLS and read policies.
alter table public.agent_runs enable row level security;
alter table public.agent_run_tasks enable row level security;
alter table public.usage_events_v2 enable row level security;
alter table public.billing_usage_ledger enable row level security;
alter table public.plugins enable row level security;
alter table public.plugin_installs enable row level security;

create policy agent_runs_select_for_members
on public.agent_runs
for select
using (exists (
  select 1 from public.memberships m
  where m.org_id = agent_runs.org_id
    and m.user_id = auth.uid()
));

create policy agent_run_tasks_select_for_members
on public.agent_run_tasks
for select
using (exists (
  select 1
  from public.agent_runs r
  join public.memberships m on m.org_id = r.org_id
  where r.id = agent_run_tasks.run_id
    and m.user_id = auth.uid()
));

create policy usage_events_v2_select_for_members
on public.usage_events_v2
for select
using (exists (
  select 1 from public.memberships m
  where m.org_id = usage_events_v2.org_id
    and m.user_id = auth.uid()
));

create policy billing_usage_ledger_select_for_members
on public.billing_usage_ledger
for select
using (exists (
  select 1 from public.memberships m
  where m.org_id = billing_usage_ledger.org_id
    and m.user_id = auth.uid()
));

create policy plugins_select_for_members_or_public
on public.plugins
for select
using (
  visibility = 'public'
  or exists (
    select 1 from public.memberships m
    where m.org_id = plugins.org_id
      and m.user_id = auth.uid()
  )
);

create policy plugin_installs_select_for_members
on public.plugin_installs
for select
using (exists (
  select 1 from public.memberships m
  where m.org_id = plugin_installs.org_id
    and m.user_id = auth.uid()
));
