-- ContextOS Cloud schema (MVP): orgs/projects + API keys + bundle/metrics ingestion.

create extension if not exists "pgcrypto";

-- Core tenancy
create table if not exists public.orgs (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.memberships (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null,
  created_at timestamptz not null default now(),
  unique(org_id, user_id)
);
create index if not exists memberships_user_id_idx on public.memberships(user_id);
create index if not exists memberships_org_id_idx on public.memberships(org_id);

create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  name text not null,
  created_at timestamptz not null default now()
);
create index if not exists projects_org_id_idx on public.projects(org_id);
create unique index if not exists projects_org_name_uniq on public.projects(org_id, name);

-- API keys (for CLI + platform builder usage)
create table if not exists public.api_keys (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  name text not null,
  key_prefix text not null,
  hashed_key text not null,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create index if not exists api_keys_org_id_idx on public.api_keys(org_id);
create unique index if not exists api_keys_hashed_key_uniq on public.api_keys(hashed_key);

-- Bundle history (bundle bytes stored in object storage; DB stores pointers + hashes)
create table if not exists public.bundle_versions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  hash text not null,
  storage_path text not null,
  size_bytes integer not null,
  created_at timestamptz not null default now()
);
create index if not exists bundle_versions_project_created_idx on public.bundle_versions(project_id, created_at desc);
create unique index if not exists bundle_versions_project_hash_uniq on public.bundle_versions(project_id, hash);

-- Product metrics snapshots (privacy-safe JSON)
create table if not exists public.product_metrics_snapshots (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  captured_at timestamptz not null,
  snapshot jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists product_metrics_project_captured_idx on public.product_metrics_snapshots(project_id, captured_at desc);

-- Marketing waitlist
create table if not exists public.waitlist_signups (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  created_at timestamptz not null default now(),
  unique(email)
);

-- Billing state (Stripe webhook updates this using service role)
create table if not exists public.billing_customers (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs(id) on delete cascade,
  stripe_customer_id text,
  stripe_subscription_id text,
  plan text not null default 'free',
  status text not null default 'inactive',
  current_period_end timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(org_id)
);
create index if not exists billing_customers_org_id_idx on public.billing_customers(org_id);

-- Usage events (optional; enables API billing/metering later)
create table if not exists public.usage_events (
  id bigserial primary key,
  org_id uuid not null references public.orgs(id) on delete cascade,
  api_key_id uuid references public.api_keys(id) on delete set null,
  endpoint text not null,
  count integer not null default 1,
  ts_bucket timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists usage_events_org_bucket_idx on public.usage_events(org_id, ts_bucket);

-- Storage buckets (bundles + future support artifacts)
insert into storage.buckets (id, name, public)
values ('bundles', 'bundles', false)
on conflict (id) do nothing;

insert into storage.buckets (id, name, public)
values ('support-bundles', 'support-bundles', false)
on conflict (id) do nothing;

-- Row Level Security
alter table public.orgs enable row level security;
alter table public.memberships enable row level security;
alter table public.projects enable row level security;
alter table public.api_keys enable row level security;
alter table public.bundle_versions enable row level security;
alter table public.product_metrics_snapshots enable row level security;
alter table public.waitlist_signups enable row level security;
alter table public.billing_customers enable row level security;
alter table public.usage_events enable row level security;

-- orgs: members can read; authenticated can create; owners can update/delete
create policy orgs_select_for_members
on public.orgs
for select
using (exists (
  select 1 from public.memberships m
  where m.org_id = orgs.id and m.user_id = auth.uid()
));

create policy orgs_insert_for_authenticated
on public.orgs
for insert
with check (auth.uid() is not null);

create policy orgs_update_for_owners
on public.orgs
for update
using (exists (
  select 1 from public.memberships m
  where m.org_id = orgs.id and m.user_id = auth.uid() and m.role = 'owner'
))
with check (exists (
  select 1 from public.memberships m
  where m.org_id = orgs.id and m.user_id = auth.uid() and m.role = 'owner'
));

create policy orgs_delete_for_owners
on public.orgs
for delete
using (exists (
  select 1 from public.memberships m
  where m.org_id = orgs.id and m.user_id = auth.uid() and m.role = 'owner'
));

-- memberships: members can read membership list; only allow first membership for org (personal org bootstrap)
create policy memberships_select_for_members
on public.memberships
for select
using (exists (
  select 1 from public.memberships m2
  where m2.org_id = memberships.org_id and m2.user_id = auth.uid()
));

create policy memberships_insert_first_member_only
on public.memberships
for insert
with check (
  auth.uid() = user_id
  and not exists (select 1 from public.memberships m where m.org_id = memberships.org_id)
);

-- projects: members can CRUD within org
create policy projects_select_for_members
on public.projects
for select
using (exists (
  select 1 from public.memberships m
  where m.org_id = projects.org_id and m.user_id = auth.uid()
));

create policy projects_insert_for_members
on public.projects
for insert
with check (exists (
  select 1 from public.memberships m
  where m.org_id = projects.org_id and m.user_id = auth.uid()
));

create policy projects_update_for_members
on public.projects
for update
using (exists (
  select 1 from public.memberships m
  where m.org_id = projects.org_id and m.user_id = auth.uid()
))
with check (exists (
  select 1 from public.memberships m
  where m.org_id = projects.org_id and m.user_id = auth.uid()
));

create policy projects_delete_for_members
on public.projects
for delete
using (exists (
  select 1 from public.memberships m
  where m.org_id = projects.org_id and m.user_id = auth.uid()
));

-- api_keys: members can read; members can create keys for themselves
create policy api_keys_select_for_members
on public.api_keys
for select
using (exists (
  select 1 from public.memberships m
  where m.org_id = api_keys.org_id and m.user_id = auth.uid()
));

create policy api_keys_insert_for_member_user
on public.api_keys
for insert
with check (
  user_id = auth.uid()
  and exists (select 1 from public.memberships m where m.org_id = api_keys.org_id and m.user_id = auth.uid())
);

-- bundle_versions: members can read; inserts come from server using service role (RLS bypass)
create policy bundle_versions_select_for_members
on public.bundle_versions
for select
using (exists (
  select 1
  from public.projects p
  join public.memberships m on m.org_id = p.org_id
  where p.id = bundle_versions.project_id and m.user_id = auth.uid()
));

-- product_metrics_snapshots: members can read; inserts come from server using service role (RLS bypass)
create policy product_metrics_select_for_members
on public.product_metrics_snapshots
for select
using (exists (
  select 1
  from public.projects p
  join public.memberships m on m.org_id = p.org_id
  where p.id = product_metrics_snapshots.project_id and m.user_id = auth.uid()
));

-- waitlist: allow public inserts; no selects
create policy waitlist_insert_public
on public.waitlist_signups
for insert
with check (true);

-- billing_customers: members can read their org billing status
create policy billing_customers_select_for_members
on public.billing_customers
for select
using (exists (
  select 1 from public.memberships m
  where m.org_id = billing_customers.org_id and m.user_id = auth.uid()
));

-- usage_events: members can read aggregate usage later (insert via server role)
create policy usage_events_select_for_members
on public.usage_events
for select
using (exists (
  select 1 from public.memberships m
  where m.org_id = usage_events.org_id and m.user_id = auth.uid()
));

