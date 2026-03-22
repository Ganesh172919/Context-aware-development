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

| Dependency | Current requirement | Why it matters |
| --- | --- | --- |
| Node.js | `>=20` | Required by the root package, build scripts, CLI, and cloud apps. |
| npm | bundled with Node | Workspace install, build, tests, packaging, and release scripts. |
| Git | required for staged runs | Needed for review-first worktree workflows and normal repo operations. |

Optional but important for specific lanes:

| Dependency | Current requirement | Used by |
| --- | --- | --- |
| Docker Desktop | recent working install | local cloud stack and container validation |
| Supabase CLI | global install or `npx` resolution | full local cloud stack |
| Python | 3.11+ recommended | experimental `platform/` lane |
| VS Code | engine `^1.109.0` for extension | `context-ide/vscode/` |

## Root Runtime Dependencies

The root package currently depends on:

| Package | Version | Purpose |
| --- | --- | --- |
| `commander` | `^14.0.3` | CLI program and subcommand composition. |
| `ws` | `^8.19.0` | WebSocket support for runtime or connected workflows. |
| `yaml` | `^2.8.1` | Human-readable structured file parsing and serialization. |
| `zod` | `^4.0.0` | Runtime validation of schemas, stores, and contracts. |

Internal runtime dependencies:

- `@contextos/contracts`
- `@contextos/core-engine`
- `@contextos/orchestration`
- `@contextos/plugins`

These are workspace-linked packages used to keep reusable logic out of the root app layer.

## Root Development Toolchain

| Package | Version | Why it was chosen |
| --- | --- | --- |
| `typescript` | `^5.9.2` | Strong typing and shared contract discipline for the main codebase. |
| `tsx` | `^4.20.5` | Fast execution of TypeScript files during development. |
| `vitest` | `^3.2.4` | TypeScript-friendly test runner with coverage support. |
| `@vitest/coverage-v8` | `^3.2.4` | Coverage reporting on the root suite. |
| `eslint` | `^9.39.2` | Static code quality checks. |
| `prettier` | `^3.8.1` | Formatting consistency. |
| `typescript-eslint` | `^8.54.0` | TypeScript-aware ESLint integration. |
| `@vscode/vsce` | `^3.6.0` | VS Code extension packaging. |

## Internal Workspaces

### `packages/contracts`

- version: `0.0.0` private workspace
- dependency focus: `zod`
- purpose: shared schemas and contract definitions

### `packages/core-engine`

- version: `0.0.0` private workspace
- dependencies: `@contextos/contracts`, `zod`
- purpose: reusable engine and graph primitives

### `packages/orchestration`

- version: `0.0.0` private workspace
- dependencies: `@contextos/contracts`, `@contextos/core-engine`, `zod`
- purpose: orchestration and coordination helpers

### `packages/plugins`

- version: `0.0.0` private workspace
- dependency focus: `zod`
- purpose: plugin-oriented contracts and helpers

### Adapter workspaces

- `@contextos/langchain-adapter` version `0.1.0`
- `@contextos/crewai-adapter` version `0.1.0`
- `@contextos/autogen-adapter` version `0.1.0`

These keep ecosystem-specific integration points out of the root runtime.

## Cloud Web Stack

`cloud/apps/web/package.json` currently uses:

| Package | Version | Purpose |
| --- | --- | --- |
| `next` | `^15.1.6` | Hosted web control plane framework. |
| `react` | `^19.0.0` | UI runtime. |
| `react-dom` | `^19.0.0` | Browser rendering. |
| `@supabase/ssr` | `^0.6.1` | Server-side Supabase support. |
| `@supabase/supabase-js` | `^2.56.0` | Supabase data/auth client. |
| `stripe` | `^17.6.0` | Billing and pricing integration. |
| `zod` | `^4.0.0` | Runtime validation in the cloud app. |

Why this stack exists:

- Next.js provides a production-capable React app and API routing model.
- Supabase covers the local/hosted data service path.
- Stripe supports the billing surface.

## Cloud Worker Stack

`cloud/apps/worker/package.json` is intentionally minimal:

| Package | Version | Purpose |
| --- | --- | --- |
| `tsx` | `^4.20.5` | Dev-time execution. |
| `typescript` | `^5.8.2` | Worker source compilation. |
| `vitest` | `^3.2.4` | Worker tests. |

This is a background service, so the dependency surface is kept small on purpose.

## VS Code Extension Stack

The VS Code extension declares:

- VS Code engine: `^1.109.0`
- `@types/vscode` at the root toolchain

Why:

- the extension is intentionally a thin wrapper, so the heavy logic remains in the root CLI and shared modules

## Documentation Website Stack

`website/package.json` currently uses:

| Package | Version | Purpose |
| --- | --- | --- |
| `@docusaurus/core` | `3.9.2` | Documentation site framework. |
| `@docusaurus/preset-classic` | `3.9.2` | Standard Docusaurus docs/blog/theme preset. |
| `@docusaurus/theme-mermaid` | `3.9.2` | Mermaid diagram rendering in the docs site. |
| `@easyops-cn/docusaurus-search-local` | `^0.55.0` | Local search index. |
| `react` | `^19.0.0` | Website runtime. |
| `react-dom` | `^19.0.0` | Website rendering. |

## External Platform Dependencies

### Docker Desktop

Used for:

- the reference cloud deployment path
- local stack validation
- container health-probe testing

Why chosen:

- standard local container runtime for multi-service development

### Supabase CLI

Used for:

- local database-backed cloud workflows
- migration-aware local resets

Why chosen:

- matches the cloud-local development path under `cloud/supabase/`

### Python 3.11+

Used for:

- the optional labs runtime in `platform/`
- its smoke test path

Why chosen:

- the Python lane is an experimental runtime surface separate from the TypeScript spine

## Compatibility Notes

- Node 20+ is the enforced baseline across the main repository.
- The root CLI/SDK lane is usable without Docker or Supabase.
- Docker and Supabase matter only for the optional cloud lane.
- Python matters only for the optional labs lane.
- The root package remains installable even if cloud apps are not deployed.

## Why These Dependencies Fit The Architecture

- Commander supports the CLI-first contract.
- Zod enforces runtime contract integrity.
- YAML and Markdown fit the repository's human-authored knowledge model.
- Vitest fits a TypeScript-heavy codebase with fast iteration needs.
- Next.js and React fit the optional cloud control plane.
- Docusaurus fits the published documentation site.

In short, the toolchain mirrors the architecture: lightweight core runtime, explicit validation, optional application surfaces, and strong documentation support.

## Dependency Management Best Practices

- Use `npm ci` for reproducible installs.
- Keep the root runtime dependency surface small.
- Keep feature-specific tools inside the lane that owns them.
- Run `npm run audit:prod` for production dependency review.
- Run `npm run licenses:check` for license verification.
- Avoid adding a root dependency when a lane-specific dependency is enough.
