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

ContextOS has two distinct deployment modes:

- root package deployment: CLI and SDK shipped as the npm package
- cloud deployment: optional web and worker applications deployed as separate services

The core local product does not require the cloud deployment to function.

## Root Package Release Path

The root package ships:

- `dist/**`
- `schemas/**`

Release-sensitive steps:

```powershell
npm run build
npm test
npm run docs:verify
npm run pack:verify
```

Practical packaged smoke path:

```powershell
npm pack
npm i -g context-aware-development
cad --help
cad check
```

## Cloud Web Deployment

The web control plane lives in:

- `cloud/apps/web/`

The repository Dockerfile builds the Next.js web app using:

- Node 20 Alpine
- dependency install stage
- build stage
- runtime stage with a non-root user and healthcheck

Production concerns:

- supply valid Supabase and Stripe environment variables
- keep the health probe enabled
- set `NEXT_PUBLIC_APP_URL` correctly

## Cloud Worker Deployment

The worker process lives in:

- `cloud/apps/worker/`

It depends on:

- the web service being healthy
- a shared internal API token
- suitable interval and concurrency settings

Key environment variables in `docker-compose.yml`:

- `CONTEXTOS_WEB_URL`
- `CONTEXTOS_INTERNAL_API_TOKEN`
- `HEALTH_PORT`
- `WORKER_INTERVAL_MS`
- `SCHEDULER_INTERVAL_MS`
- `WORKER_LIMIT`

## Docker Compose Path

The provided `docker-compose.yml` is the easiest reference deployment for the optional cloud lane.

High-level behavior:

- starts `cloud-web`
- waits for health
- starts `cloud-worker`
- exposes ports `3000` and `3001`

## Local Deployment-Like Validation

Before shipping:

```powershell
npm run release:verify
npm run cloud:web:typecheck
npm run cloud:web:test
npm run cloud:worker:typecheck
npm run cloud:worker:test
npm run website:build
npm run vscode:package
```

## Release Discipline

Current release expectations include:

- core build and tests
- docs generation and checks
- package verification
- VS Code package smoke
- website build smoke
- cloud typecheck and tests
- dependency and license checks
- Python smoke where relevant

## Deployment Best Practices

- keep the root CLI/SDK lane releasable independently of the cloud lane
- treat cloud deployment health as additive, not substitutive
- use health probes and structured verification scripts
- keep versioned contracts explicit when changing cloud APIs
- do not let deployment-only logic leak into the core local product flow
