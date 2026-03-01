-- Extend agent_runs status constraint for runner-first dispatch.
-- Adds: awaiting_runner

alter table public.agent_runs
  drop constraint if exists agent_runs_status_check;

alter table public.agent_runs
  add constraint agent_runs_status_check
    check (status in ('queued', 'running', 'awaiting_runner', 'completed', 'failed', 'canceled'));

