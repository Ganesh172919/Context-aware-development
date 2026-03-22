---
doc_id: DOC-HANDBOOK-DEPLOYMENT
owner: ContextOS Maintainers
audience:
  - maintainer
  - engineer
  - platform-operator
status: active
last_verified: 2026-03-22
review_cycle_days: 30
source_of_truth: narrative
depends_on:
  - docs/handbook/TESTING.md
  - Dockerfile
  - docker-compose.yml
  - docs/DEPLOYMENT.md
  - docs/RELEASE.md
---

# Deployment Guide

## Deployment Model

ContextOS has two distinct release surfaces:

1. The root npm package, which ships the stable CLI and TypeScript SDK.
2. The optional cloud control plane, which ships the web and worker applications as separate services.

These surfaces are related, but they are not the same product lane.
The CLI/SDK must remain releasable even when the cloud lane is not in use.

## Surface 1: Root Package Deployment

### What ships

The root package intentionally publishes:

- `dist/**`
- `schemas/**`

### Baseline release sequence

```powershell
npm run build
npm test
npm run docs:verify
npm run pack:verify
```

### Package smoke verification

```powershell
npm pack
npm i -g context-aware-development
cad --help
cad check
```

This step matters because a repository-local build can succeed while the packaged install path is still broken.

## Surface 2: Cloud Control Plane Deployment

### Cloud web app

Primary location:

- `cloud/apps/web/`

The top-level `Dockerfile` builds the web app using a multi-stage flow:

- Node 20 Alpine dependency stage
- builder stage with `next build`
- runtime stage with a non-root user
- healthcheck against `/api/health?check=ready`

Required production concerns:

- valid Supabase environment values
- valid Stripe secrets if billing paths are used
- correct `NEXT_PUBLIC_APP_URL`
- a shared `CONTEXTOS_INTERNAL_API_TOKEN` with the worker

### Cloud worker

Primary location:

- `cloud/apps/worker/`

The worker Dockerfile:

- builds the TypeScript worker
- runs as a non-root user
- exposes health on port `3001`
- uses `/ready` for container health checks

Important worker configuration:

- `CONTEXTOS_WEB_URL`
- `CONTEXTOS_INTERNAL_API_TOKEN`
- `HEALTH_PORT`
- `WORKER_INTERVAL_MS`
- `SCHEDULER_INTERVAL_MS`
- `WORKER_LIMIT`

## Docker Compose Reference Deployment

The checked-in `docker-compose.yml` is the easiest reference deployment for the cloud lane.

High-level behavior:

1. build and start `cloud-web`
2. wait for the web health check to pass
3. build and start `cloud-worker`
4. expose ports `3000` and `3001`

This compose file expects:

- a Supabase service to be available externally or locally
- environment variables for Supabase and optional Stripe keys
- a shared internal API token

## Local Production-Like Validation

Before shipping a release or a significant deployment change, run the release-oriented gates:

```powershell
npm run release:verify
npm run cloud:web:typecheck
npm run cloud:web:test
npm run cloud:worker:typecheck
npm run cloud:worker:test
npm run website:build
npm run vscode:package
```

Add `npm run labs:python:smoke` when you changed the experimental Python lane and need confidence there too.

## Environment And Secrets Checklist

### Root package lane

- Node 20+ runtime
- packaged `dist/` output
- any provider keys required by the workflows you expect users to run

### Cloud lane

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`
- `NEXT_PUBLIC_APP_URL`
- `CONTEXTOS_INTERNAL_API_TOKEN`
- optional Stripe variables if billing is enabled

## Health Checks And Operational Signals

### Cloud web

- container healthcheck probes `http://localhost:3000/api/health?check=ready`
- the service should not be considered ready until that endpoint is healthy

### Cloud worker

- container healthcheck probes `http://localhost:3001/ready`
- the worker should share the internal API token used by the web app

### Local stack

When using `cad local up`, operational logs are written under `.cad/local/`.
Those logs are the first place to look during startup failures:

- `.cad/local/cloud-web.log`
- `.cad/local/cloud-worker.log`
- `.cad/local/runner.log`

## Rollout Strategy

### Stable root product

The safest release strategy for the core product is:

1. run build/test/docs/package verification
2. verify `npm pack`
3. smoke the installed `cad` binary
4. publish the npm package only after those checks pass

### Cloud lane

The safest rollout strategy for the cloud lane is:

1. typecheck and test the web and worker apps
2. build the containers
3. validate health probes locally or in a staging environment
4. deploy the web app first
5. deploy the worker after the web health endpoint is stable

## Operational Best Practices

- Keep the root CLI/SDK lane independently releasable.
- Treat cloud deployment as additive, not mandatory.
- Keep health probes enabled in all environments.
- Use explicit environment configuration rather than hidden runtime defaults.
- Keep versioned API contracts explicit when cloud behavior changes.
- Preserve the local-first architecture even when adding hosted features.

## What Deployment Does Not Mean Here

Deployment in this repository does not mean "everything in the repo ships together as one service."
It means:

- the CLI/SDK package can ship on its own
- the cloud lane can ship as a pair of services
- the docs site and VS Code extension have their own build/release workflows

That separation is deliberate and should be preserved.
