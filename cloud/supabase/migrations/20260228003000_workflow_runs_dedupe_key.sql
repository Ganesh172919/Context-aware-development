-- Add a stable dedupe key for workflow runs (cron/webhook idempotency).

alter table public.workflow_runs
  add column if not exists dedupe_key text;

create unique index if not exists idx_workflow_runs_dedupe
  on public.workflow_runs (workflow_id, dedupe_key);

