---
doc_id: DOC-HANDBOOK-INSTALLATION
owner: ContextOS Maintainers
audience:
  - engineer
  - contributor
  - maintainer
status: active
last_verified: 2026-03-22
review_cycle_days: 30
source_of_truth: narrative
depends_on:
  - docs/handbook/README.md
  - package.json
  - src/runtime/doctor.ts
---

# Installation And Local Setup

## Prerequisites

Required for the core CLI/SDK lane:

- Node.js 20 or newer
- npm
- Git

Optional but useful:

- Docker Desktop for `cad local up`
- Supabase CLI, or the ability to resolve `npx supabase`
- Python 3.11+ for the labs smoke test

## Step-By-Step Local Setup

### 1. Install dependencies

```powershell
npm ci
```

### 2. Build the repository

```powershell
npm run build
```

### 3. Run baseline health checks

```powershell
node dist/cli.js doctor --json
node dist/cli.js check
npm test
```

### 4. Explore the CLI

```powershell
node dist/cli.js --help
node dist/cli.js ctx --help
node dist/cli.js agent --help
```

### 5. Run a basic package flow

```powershell
node dist/cli.js ctx package --task "Understand the repository architecture" --format summary
```

## Recommended First-Run Sequence

For a clean local walkthrough:

```powershell
npm ci
npm run build
node dist/cli.js doctor --json
node dist/cli.js check
node dist/cli.js ctx package --task "Trace token hotspots in local agent runs" --budget-tokens 1200 --format summary
node dist/cli.js agent local profile --requirement "Add a smoke test for package install" --validation-profile fast --budget-tokens 1200 --json
```

## Running Without A Build

For development-time CLI iteration:

```powershell
npx tsx src/cli.ts --help
npx tsx src/cli.ts ctx package --task "Inspect retrieval behavior" --format summary
```

This is useful when you are changing TypeScript source and want faster feedback than a full build.

## Optional Local Cloud Stack

If you want the web and worker surfaces in addition to the core CLI:

```powershell
node dist/cli.js local up --lite --demo --json
node dist/cli.js ui --once
```

For a fuller cloud-local experience, ensure Docker and Supabase prerequisites are available first.

## Packaged Usage

To test the published package path:

```powershell
npm pack
npm i -g context-aware-development
cad --help
cad check
```

## Environment Setup Checklist

- dependencies installed with `npm ci`
- repository built with `npm run build`
- `node dist/cli.js doctor --json` reports no blocking failures
- `node dist/cli.js check` passes
- tests pass for your target area before you make changes

## Compatibility Notes

- Node.js 20+ is required by `package.json`
- the CLI/SDK core works without Docker or Supabase
- cloud-local workflows require additional tooling and services
- optional Python commands only matter if you use the `platform/` lane

## If Setup Fails Early

Start here:

- Node or npm issue: rerun `node --version` and `npm --version`
- project health issue: run `node dist/cli.js doctor --json`
- docs or generated artifact drift: run `npm run docs:check`
- build failure: run `npm run typecheck`

Then continue with `docs/handbook/TROUBLESHOOTING.md`.
