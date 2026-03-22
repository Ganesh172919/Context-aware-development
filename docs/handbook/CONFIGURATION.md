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

ContextOS tries to stay configuration-light for the core local lane.
The main defaults are:

- discover the project root from `.cad/project.json`
- use local file-backed stores
- keep logs on stderr and structured output on stdout
- enable cache reuse unless told otherwise

## Project Layout Configuration

The workspace marker is:

- `.cad/project.json`

Default manifest shape:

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

Project root resolution order:

1. `--project-root <path>`
2. `CAD_PROJECT_ROOT`
3. upward search for `.cad/project.json`
4. current working directory

## Core CLI Options

Global options currently available at the root CLI:

- `--project-root <path>`
- `--cache-policy <policy>`

Supported cache policies:

- `read-write`
- `read-only`

## Important Environment Variables

### Core local lane

- `CAD_PROJECT_ROOT`: overrides project-root discovery
- `CAD_CACHE_POLICY`: controls runtime cache mutation behavior
- `CAD_LOG_STDERR`: keeps logs on stderr; defaults to `1`
- `CAD_DEBUG=1`: includes stack traces for top-level CLI failures

### Local cloud stack and web app

When `cad local up` writes `.env.local` for `cloud/apps/web`, it configures values like:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`
- `NEXT_PUBLIC_APP_URL`
- `CONTEXTOS_DEV_MODE`
- `CONTEXTOS_LOCAL_BACKEND`
- `CONTEXTOS_INTERNAL_API_TOKEN`
- `CONTEXTOS_PROJECT_ROOT`

### Worker and runner lane

The local stack also uses values such as:

- `CAD_LOCAL_WEB_URL`
- `CONTEXTOS_WEB_URL`
- `HEALTH_PORT`
- `WORKER_INTERVAL_MS`
- `SCHEDULER_INTERVAL_MS`
- `WORKER_LIMIT`

## Secrets

The core CLI and SDK resolve secrets in this order:

1. environment variables
2. `.cad/secrets.json`
3. provider-specific defaults only where credentials are not required

Start from:

- `.cad/secrets.example.json`

Best practice:

- copy the example to `.cad/secrets.json`
- keep only the providers you use
- do not commit that file

## Cache Configuration

Context caches live under:

- `.cad/cache/context/`

Cache categories include:

- retrieval corpus cache
- semsearch embedding cache
- context index cache

Operational rules:

- `read-only` mode prevents cache writes and deletions
- caches are derived artifacts, not source-of-truth data
- deleting caches is safe if you want a clean recomputation

## Task Session And Lease Configuration

Default local runtime state:

- task sessions: `.cad/task-sessions/`
- analytics: `.cad/analytics/events.jsonl`
- leases: `.cad/leases/`

Most callers can override paths, but the defaults are the intended standard.

## VS Code Configuration

The extension supports settings such as:

- `contextos.cadCommand`
- `contextos.retrievalProfileFile`
- `contextos.defaultPackageProfile`
- `contextos.defaultSemsearchProfile`
- `contextos.enableExperimentalFeatures`

Use `contextos.cadCommand` if the extension cannot discover your CLI path reliably.

## Configuration Best Practices

- prefer project-root discovery over hard-coded absolute paths
- keep store paths relative in `.cad/project.json`
- use environment variables for machine-specific secrets
- keep experimental feature flags explicit
- avoid editing runtime-owned `.cad/runs/*` artifacts manually

## Safe Customization Examples

### Run from a nested directory

```powershell
node dist/cli.js --project-root C:\path\to\repo check
```

### Force read-only cache mode

```powershell
$env:CAD_CACHE_POLICY="read-only"
node dist/cli.js ctx package --task "Inspect retrieval behavior"
```

### Repoint the project root for a shell session

```powershell
$env:CAD_PROJECT_ROOT="C:\path\to\repo"
node dist/cli.js metrics --json
```
