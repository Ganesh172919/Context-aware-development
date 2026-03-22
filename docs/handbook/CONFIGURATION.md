---
doc_id: DOC-HANDBOOK-CONFIGURATION
owner: ContextOS Maintainers
audience:
  - engineer
  - contributor
status: active
last_verified: 2026-03-22
review_cycle_days: 30
source_of_truth: narrative
depends_on:
  - docs/handbook/INSTALLATION.md
  - src/runtime/projectManifest.ts
  - src/runtime/projectLayout.ts
  - src/runtime/contextCache.ts
  - src/local/localStack.ts
---

# Configuration Guide

## Configuration Philosophy

ContextOS is intentionally configuration-light for the stable local lane.
The default behavior is:

- discover the project root automatically
- load repository-authored stores from predictable locations
- keep logs on stderr and structured output on stdout
- reuse caches when it is safe to do so

Configuration exists to redirect or tune those defaults, not to make the system depend on a large settings surface.

## Configuration Precedence

When multiple configuration sources exist, use this mental model:

1. Explicit CLI flags
2. Environment variables
3. `.cad/project.json`
4. Hard-coded defaults

For project-root discovery specifically, the order is:

1. `--project-root <path>`
2. `CAD_PROJECT_ROOT`
3. upward search for `.cad/project.json`
4. current working directory

## Project Manifest

The workspace marker for the stable product spine is `.cad/project.json`.

Default manifest:

```json
{
  "schema_version": 1,
  "stores": {
    "context": "Context",
    "iterations": "Iterations",
    "registries": "agent-cognition-research/registries"
  }
}
```

This file controls the store roots that the runtime resolves.
Keep these paths relative to the project root unless you have a strong reason not to.

## Core CLI Configuration

### Global CLI options

The root CLI currently exposes two global knobs that matter to most workflows:

- `--project-root <path>`
- `--cache-policy read-write|read-only`

### Cache policy behavior

- `read-write`: the default; runtime caches may be created or updated.
- `read-only`: caches may be read but not mutated or deleted.

`read-only` is useful for reproducibility-sensitive analysis or when you do not want a command to change the local cache state.

## Environment Variables

### Core runtime and CLI

| Variable | Purpose | Notes |
| --- | --- | --- |
| `CAD_PROJECT_ROOT` | Overrides project-root discovery. | Used when `--project-root` is not provided. |
| `CAD_CACHE_POLICY` | Sets default cache mode. | Overridden by `--cache-policy`. |
| `CAD_LOG_STDERR` | Sends logs to stderr. | Defaults to `1` in `src/cli.ts`. |
| `CAD_DEBUG` | Includes stack traces in top-level CLI failures. | Useful for debugging unexpected errors. |

### Provider and secrets layer

The checked-in secrets template currently includes keys such as:

- `CAD_LLM_PROVIDER`
- `CAD_OPENAI_API_KEY`
- `CAD_OPENAI_MODEL`
- `CAD_ANTHROPIC_API_KEY`
- `CAD_ANTHROPIC_MODEL`
- `CAD_GEMINI_API_KEY`
- `CAD_GEMINI_MODEL`
- `CAD_OLLAMA_HOST`

Resolution order is:

1. environment variables
2. `.cad/secrets.json`
3. provider defaults only when credentials are not required

### Local cloud stack and web app

`cad local up` generates `cloud/apps/web/.env.local` and can populate values such as:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`
- `NEXT_PUBLIC_APP_URL`
- `CONTEXTOS_DEV_MODE`
- `CONTEXTOS_LOCAL_BACKEND`
- `CONTEXTOS_INTERNAL_API_TOKEN`
- `CONTEXTOS_PROJECT_ROOT`

These values are generated because the local stack is treated as an orchestrated runtime, not a manual multi-terminal setup.

### Worker and runner

The local cloud lane also uses variables such as:

- `CAD_LOCAL_WEB_URL`
- `CONTEXTOS_WEB_URL`
- `HEALTH_PORT`
- `WORKER_INTERVAL_MS`
- `SCHEDULER_INTERVAL_MS`
- `WORKER_LIMIT`

Those values primarily matter for background processing and health probes.

## Secrets Management

Use `.cad/secrets.example.json` as the starting point:

```powershell
Copy-Item .cad\secrets.example.json .cad\secrets.json
```

Best practices:

- keep only the providers you actually use
- prefer environment variables in CI or shared automation
- never commit `.cad/secrets.json`
- avoid mixing multiple provider defaults unless the workflow needs them

## Runtime State Configuration

### Cache locations

Context-related caches live under:

- `.cad/cache/context/`

The main cache categories are:

- retrieval corpus cache
- context index cache
- semsearch embedding cache

Caches are derived artifacts. It is safe to delete them when you want a clean recomputation.

### Task and analytics state

Default runtime state lives at:

- task sessions: `.cad/task-sessions/`
- analytics events: `.cad/analytics/events.jsonl`
- retrieval feedback: `.cad/feedback/events.jsonl`
- leases: `.cad/leases/`
- recommendations: `.cad/recommendations/`

### Run artifacts

Local-agent run state lives under `.cad/runs/<run-id>/`.
Treat this as runtime-owned data, not hand-authored source.

## Retrieval Configuration

Retrieval behavior is influenced by:

- task text
- explicit or active goals
- components
- strategy selection
- package budget limits
- optional profile files
- optional feedback-derived acceptance priors

Relevant profile and tuning assets live in:

- `docs/eval/profiles/retrieval-profiles.yml`
- `docs/eval/suites/`

Use these when you want repeatable retrieval behavior across environments instead of ad hoc flags.

## Local Stack Configuration

The local stack supports multiple modes:

- `lite`: lower-friction local web experience
- `full`: Supabase-backed local cloud path with worker and runner support

The local stack writes operational state under `.cad/local/`, including:

- generated web environment file
- process logs
- runner backup and cloud backup files
- local stack state JSON

This design keeps local cloud bootstrapping repeatable and inspectable.

## VS Code Extension Configuration

The extension exposes user settings including:

- `contextos.cadCommand`
- `contextos.retrievalProfileFile`
- `contextos.defaultPackageProfile`
- `contextos.defaultSemsearchProfile`
- `contextos.enableExperimentalFeatures`

Use `contextos.cadCommand` when the extension cannot infer the CLI path from the workspace.

## Safe Customization Patterns

### Run from a nested directory against the repository root

```powershell
node dist/cli.js --project-root C:\path\to\repo check
```

### Force cache reads without writes

```powershell
$env:CAD_CACHE_POLICY="read-only"
node dist/cli.js ctx package --task "Inspect retrieval behavior"
```

### Repoint the project root for one shell session

```powershell
$env:CAD_PROJECT_ROOT="C:\path\to\repo"
node dist/cli.js metrics --json
```

### Use a specific retrieval profile

```powershell
node dist/cli.js ctx package --task "Improve retrieval diagnostics" --profile default --profile-file docs/eval/profiles/retrieval-profiles.yml
```

## Configuration Best Practices

- Keep `.cad/project.json` simple and repository-relative.
- Put machine-specific secrets in environment variables or `.cad/secrets.json`.
- Treat caches and run artifacts as disposable operational state.
- Keep explicit profile files under version control when they influence team workflows.
- Avoid reconfiguring secondary surfaces to behave differently from the stable CLI unless that divergence is intentional and documented.
