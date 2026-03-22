---
doc_id: DOC-HANDBOOK-DEPENDENCIES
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
  - docs/handbook/OVERVIEW.md
  - package.json
  - Dockerfile
---

# Dependencies, Tools, And Frameworks

## Runtime Baseline

- Node.js `>=20`

Why:

- the repository is authored as a modern TypeScript and ESM codebase
- build, CLI, tests, and cloud surfaces assume current Node capabilities

## Core Production Dependencies

### `commander`

Purpose:

- defines the CLI interface in `src/cli.ts`

Why chosen:

- mature, widely used command-line framework
- good fit for a multi-command CLI with nested help and options

### `zod`

Purpose:

- validates persisted and external data at boundaries

Why chosen:

- keeps schema validation close to TypeScript types
- useful for stores, runtime files, and contract enforcement

### `yaml`

Purpose:

- supports structured human-authored store data and examples

Why chosen:

- readable for contributors
- fits context-unit and registry-adjacent workflows

### `ws`

Purpose:

- websocket support for runtime or cloud-connected features

Why chosen:

- lightweight standard Node websocket package

## Internal Workspace Packages

- `@contextos/contracts`
- `@contextos/core-engine`
- `@contextos/orchestration`
- `@contextos/plugins`

Why they exist:

- separate reusable contracts and shared implementation concerns from top-level app code
- allow the root package to bundle reusable internal modules cleanly

## Development Dependencies

### TypeScript

Purpose:

- typed source language for the repository

Why chosen:

- fits the size of the codebase and the importance of contract clarity

### `tsx`

Purpose:

- run TypeScript source directly in development

Why chosen:

- fast dev loop for CLI and scripts

### Vitest

Purpose:

- unit, integration, docs, and workflow testing

Why chosen:

- modern TypeScript-friendly test runner
- suitable coverage support and configuration flexibility

### ESLint and Prettier

Purpose:

- maintain code quality and formatting consistency

Why chosen:

- standard tooling for long-lived TypeScript repositories

### `@vscode/vsce`

Purpose:

- package the VS Code extension

## Supporting Platform Dependencies

### Docker Desktop

Used for:

- local cloud stack workflows
- container-based validation

Not required for:

- the core CLI/SDK lane

### Supabase CLI

Used for:

- local cloud and database workflows

Why chosen:

- aligns with the cloud-local development path under `cloud/supabase`

### Python 3.11+

Used for:

- optional labs runtime smoke tests under `platform/`

## Frontend And Cloud Frameworks

### Next.js

Used in:

- `cloud/apps/web`

Why chosen:

- provides the web control plane and production-ready app framework for the cloud lane

## Compatibility Notes

- Node 20+ is the enforced baseline
- Docker and Supabase are optional for the core product, required for some cloud-local flows
- Python is optional unless you touch the experimental labs lane
- the core package remains installable without the cloud web app at runtime

## Dependency Management Best Practices

- use `npm ci` for reproducible installs
- keep runtime dependencies minimal on the root package
- keep feature-specific tooling in the lane that needs it
- verify production dependencies with `npm run audit:prod`
- verify licenses with `npm run licenses:check`
