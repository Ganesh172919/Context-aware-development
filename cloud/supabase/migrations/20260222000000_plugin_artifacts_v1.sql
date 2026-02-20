-- ContextOS Cloud plugin artifacts v1:
-- - plugin distribution via Supabase storage
-- - artifact metadata stored on plugins table

alter table public.plugins
  add column if not exists artifact_path text,
  add column if not exists artifact_sha256 text,
  add column if not exists artifact_size_bytes integer,
  add column if not exists entrypoint text,
  add column if not exists capabilities jsonb not null default '{}'::jsonb;

create index if not exists plugins_org_created_with_artifacts_idx
on public.plugins(org_id, created_at desc)
where artifact_path is not null;

-- Storage bucket for plugin artifacts (private by default; visibility handled in API).
insert into storage.buckets (id, name, public)
values ('plugin-artifacts', 'plugin-artifacts', false)
on conflict (id) do nothing;

