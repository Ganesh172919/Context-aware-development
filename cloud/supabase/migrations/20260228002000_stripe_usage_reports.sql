-- Track metered usage reporting to Stripe for idempotency and auditability.

create table if not exists public.stripe_usage_reports (
  id bigserial primary key,
  org_id uuid not null references public.orgs(id) on delete cascade,
  month_bucket date not null,
  metric text not null,
  stripe_subscription_id text not null,
  stripe_subscription_item_id text not null,
  reported_quantity bigint not null default 0,
  last_usage_record_id text,
  reported_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, month_bucket, metric, stripe_subscription_item_id)
);

create index if not exists idx_stripe_usage_reports_org_month
on public.stripe_usage_reports(org_id, month_bucket desc);

drop trigger if exists stripe_usage_reports_set_updated_at on public.stripe_usage_reports;
create trigger stripe_usage_reports_set_updated_at
before update on public.stripe_usage_reports
for each row execute function public.set_updated_at();

alter table public.stripe_usage_reports enable row level security;

create policy stripe_usage_reports_select_for_members
on public.stripe_usage_reports
for select
using (
  exists (
    select 1
    from public.memberships m
    where m.org_id = stripe_usage_reports.org_id
      and m.user_id = auth.uid()
  )
);

