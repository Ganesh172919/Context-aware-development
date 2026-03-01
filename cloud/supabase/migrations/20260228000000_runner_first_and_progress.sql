-- Migration: Runner-first execution model, progress tracking, feature flags,
-- workflow engine, plugin marketplace expansion, analytics, abuse detection.
-- Created: 2026-02-28

-- ---------------------------------------------------------------------------
-- 1. Agent run progress tracking
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.agent_run_progress (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id        uuid NOT NULL REFERENCES public.orgs(id) ON DELETE CASCADE,
  run_id        uuid NOT NULL REFERENCES public.agent_runs(id) ON DELETE CASCADE,
  attempt       int NOT NULL DEFAULT 1,
  phase         text NOT NULL DEFAULT 'init',
  pct           int NOT NULL DEFAULT 0 CHECK (pct >= 0 AND pct <= 100),
  message       text NOT NULL DEFAULT '',
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (run_id, attempt, phase)
);

CREATE INDEX idx_agent_run_progress_run ON public.agent_run_progress (run_id, attempt);
CREATE INDEX idx_agent_run_progress_org ON public.agent_run_progress (org_id, updated_at DESC);

ALTER TABLE public.agent_run_progress ENABLE ROW LEVEL SECURITY;

CREATE POLICY "org members read progress" ON public.agent_run_progress
  FOR SELECT USING (
    org_id IN (SELECT org_id FROM public.memberships WHERE user_id = auth.uid())
  );

-- ---------------------------------------------------------------------------
-- 2. Feature flags (DB-backed, org-level overrides)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.feature_flags (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id        uuid REFERENCES public.orgs(id) ON DELETE CASCADE,
  flag_name     text NOT NULL,
  enabled       boolean NOT NULL DEFAULT false,
  metadata      jsonb DEFAULT '{}',
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, flag_name)
);

-- Global flags have org_id = NULL
CREATE UNIQUE INDEX idx_feature_flags_global
  ON public.feature_flags (flag_name) WHERE org_id IS NULL;

CREATE INDEX idx_feature_flags_org ON public.feature_flags (org_id) WHERE org_id IS NOT NULL;

ALTER TABLE public.feature_flags ENABLE ROW LEVEL SECURITY;

CREATE POLICY "org members read own flags" ON public.feature_flags
  FOR SELECT USING (
    org_id IS NULL OR
    org_id IN (SELECT org_id FROM public.memberships WHERE user_id = auth.uid())
  );

-- ---------------------------------------------------------------------------
-- 3. Workflow engine tables
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.workflow_definitions (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id        uuid NOT NULL REFERENCES public.orgs(id) ON DELETE CASCADE,
  project_id    uuid REFERENCES public.projects(id) ON DELETE CASCADE,
  name          text NOT NULL,
  description   text NOT NULL DEFAULT '',
  enabled       boolean NOT NULL DEFAULT true,
  trigger_type  text NOT NULL CHECK (trigger_type IN ('cron', 'webhook', 'bundle_push', 'metric_upload', 'manual')),
  trigger_config jsonb NOT NULL DEFAULT '{}',
  action_type   text NOT NULL CHECK (action_type IN ('agent_run', 'plugin_execute', 'webhook_call')),
  action_config jsonb NOT NULL DEFAULT '{}',
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_workflow_defs_org ON public.workflow_definitions (org_id, enabled);
CREATE INDEX idx_workflow_defs_cron ON public.workflow_definitions (trigger_type, enabled)
  WHERE trigger_type = 'cron' AND enabled = true;

ALTER TABLE public.workflow_definitions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "org members manage workflows" ON public.workflow_definitions
  FOR ALL USING (
    org_id IN (SELECT org_id FROM public.memberships WHERE user_id = auth.uid())
  );

CREATE TABLE IF NOT EXISTS public.workflow_runs (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id        uuid NOT NULL REFERENCES public.orgs(id) ON DELETE CASCADE,
  workflow_id   bigint NOT NULL REFERENCES public.workflow_definitions(id) ON DELETE CASCADE,
  status        text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'completed', 'failed', 'canceled')),
  trigger_data  jsonb DEFAULT '{}',
  linked_run_id uuid,
  started_at    timestamptz,
  completed_at  timestamptz,
  error         text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_workflow_runs_org ON public.workflow_runs (org_id, created_at DESC);
CREATE INDEX idx_workflow_runs_workflow ON public.workflow_runs (workflow_id, status);

ALTER TABLE public.workflow_runs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "org members read workflow runs" ON public.workflow_runs
  FOR SELECT USING (
    org_id IN (SELECT org_id FROM public.memberships WHERE user_id = auth.uid())
  );

-- ---------------------------------------------------------------------------
-- 4. Plugin marketplace expansion
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.plugin_versions (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  plugin_id     uuid NOT NULL REFERENCES public.plugins(id) ON DELETE CASCADE,
  version       text NOT NULL,
  manifest      jsonb NOT NULL DEFAULT '{}',
  artifact_url  text,
  artifact_sha256 text,
  artifact_size_bytes bigint DEFAULT 0,
  published_by  uuid,
  status        text NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'deprecated', 'yanked')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (plugin_id, version)
);

CREATE INDEX idx_plugin_versions_plugin ON public.plugin_versions (plugin_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.plugin_signatures (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  plugin_id     uuid NOT NULL REFERENCES public.plugins(id) ON DELETE CASCADE,
  version_id    bigint NOT NULL REFERENCES public.plugin_versions(id) ON DELETE CASCADE,
  publisher_key text NOT NULL,
  signature     text NOT NULL,
  algorithm     text NOT NULL DEFAULT 'ed25519',
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_plugin_signatures_version ON public.plugin_signatures (version_id);

CREATE TABLE IF NOT EXISTS public.plugin_reviews (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  plugin_id     uuid NOT NULL REFERENCES public.plugins(id) ON DELETE CASCADE,
  org_id        uuid NOT NULL REFERENCES public.orgs(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL,
  rating        int NOT NULL CHECK (rating >= 1 AND rating <= 5),
  comment       text NOT NULL DEFAULT '',
  moderation_status text NOT NULL DEFAULT 'pending' CHECK (moderation_status IN ('pending', 'approved', 'rejected')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (plugin_id, user_id)
);

CREATE INDEX idx_plugin_reviews_plugin ON public.plugin_reviews (plugin_id, moderation_status);

CREATE TABLE IF NOT EXISTS public.plugin_usage_events (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id        uuid NOT NULL REFERENCES public.orgs(id) ON DELETE CASCADE,
  plugin_id     uuid NOT NULL REFERENCES public.plugins(id) ON DELETE CASCADE,
  event_type    text NOT NULL CHECK (event_type IN ('install', 'uninstall', 'execute', 'error')),
  metadata      jsonb DEFAULT '{}',
  occurred_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_plugin_usage_org ON public.plugin_usage_events (org_id, occurred_at DESC);
CREATE INDEX idx_plugin_usage_plugin ON public.plugin_usage_events (plugin_id, event_type);

-- ---------------------------------------------------------------------------
-- 5. Product analytics events (partitioned by month)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.product_events (
  id            bigint GENERATED ALWAYS AS IDENTITY,
  org_id        uuid NOT NULL REFERENCES public.orgs(id) ON DELETE CASCADE,
  user_id       uuid,
  event_name    text NOT NULL,
  properties    jsonb DEFAULT '{}',
  occurred_at   timestamptz NOT NULL DEFAULT now(),
  month_bucket  text NOT NULL DEFAULT to_char(now(), 'YYYY-MM')
) PARTITION BY RANGE (occurred_at);

-- Create partitions for 2026
CREATE TABLE IF NOT EXISTS public.product_events_2026_01
  PARTITION OF public.product_events
  FOR VALUES FROM ('2026-01-01') TO ('2026-02-01');

CREATE TABLE IF NOT EXISTS public.product_events_2026_02
  PARTITION OF public.product_events
  FOR VALUES FROM ('2026-02-01') TO ('2026-03-01');

CREATE TABLE IF NOT EXISTS public.product_events_2026_03
  PARTITION OF public.product_events
  FOR VALUES FROM ('2026-03-01') TO ('2026-04-01');

CREATE TABLE IF NOT EXISTS public.product_events_2026_04
  PARTITION OF public.product_events
  FOR VALUES FROM ('2026-04-01') TO ('2026-05-01');

CREATE TABLE IF NOT EXISTS public.product_events_2026_05
  PARTITION OF public.product_events
  FOR VALUES FROM ('2026-05-01') TO ('2026-06-01');

CREATE TABLE IF NOT EXISTS public.product_events_2026_06
  PARTITION OF public.product_events
  FOR VALUES FROM ('2026-06-01') TO ('2026-07-01');

CREATE INDEX idx_product_events_org ON public.product_events (org_id, occurred_at DESC);
CREATE INDEX idx_product_events_name ON public.product_events (event_name, occurred_at DESC);

ALTER TABLE public.product_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY "org members read product events" ON public.product_events
  FOR SELECT USING (
    org_id IN (SELECT org_id FROM public.memberships WHERE user_id = auth.uid())
  );

-- ---------------------------------------------------------------------------
-- 6. Abuse detection signals
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.abuse_signals (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id        uuid NOT NULL REFERENCES public.orgs(id) ON DELETE CASCADE,
  signal_type   text NOT NULL CHECK (signal_type IN ('bursty_errors', 'runner_failures', 'excessive_publish', 'suspicious_artifacts', 'rate_limit_abuse')),
  severity      text NOT NULL DEFAULT 'low' CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  details       jsonb NOT NULL DEFAULT '{}',
  resolved      boolean NOT NULL DEFAULT false,
  resolved_at   timestamptz,
  resolved_by   uuid,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_abuse_signals_org ON public.abuse_signals (org_id, created_at DESC);
CREATE INDEX idx_abuse_signals_unresolved ON public.abuse_signals (resolved, severity)
  WHERE resolved = false;

ALTER TABLE public.abuse_signals ENABLE ROW LEVEL SECURITY;

CREATE POLICY "org members read abuse signals" ON public.abuse_signals
  FOR SELECT USING (
    org_id IN (SELECT org_id FROM public.memberships WHERE user_id = auth.uid())
  );

-- ---------------------------------------------------------------------------
-- 7. Stripe webhook event deduplication
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.stripe_processed_events (
  event_id      text PRIMARY KEY,
  event_type    text NOT NULL,
  processed_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_stripe_events_type ON public.stripe_processed_events (event_type, processed_at DESC);

-- ---------------------------------------------------------------------------
-- 8. API key scoping
-- ---------------------------------------------------------------------------
ALTER TABLE public.api_keys ADD COLUMN IF NOT EXISTS scopes text[] DEFAULT ARRAY['read', 'write'];
ALTER TABLE public.api_keys ADD COLUMN IF NOT EXISTS last_used_at timestamptz;
ALTER TABLE public.api_keys ADD COLUMN IF NOT EXISTS usage_count bigint DEFAULT 0;

-- ---------------------------------------------------------------------------
-- 9. Additional indexes for performance
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_usage_events_v2_org_month
  ON public.usage_events_v2 (org_id, occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_log_events_org_created
  ON public.audit_log_events (org_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_worker_jobs_claim
  ON public.worker_jobs (status, available_at, priority)
  WHERE status = 'queued';
