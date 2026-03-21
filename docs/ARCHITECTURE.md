---
doc_id: DOC-ARCHITECTURE
owner: ContextOS Maintainers
audience:
  - engineer
  - maintainer
status: active
last_verified: 2026-03-20
review_cycle_days: 30
source_of_truth: narrative
depends_on:
  - README.md
  - cloud/README.md
  - context-ide/vscode/README.md
  - platform/README.md
  - docs/DAEMON_PROTOCOL.md
  - research/README.md
---

# ContextOS Architecture

## Executive Summary

ContextOS is a CLI-first product for developer workflows that need persistent context, deterministic retrieval, and review-first agent execution.

The primary product loop is:

- `Retrieve`: select the minimum viable context package for a task.
- `Run`: execute a review-first local agent run with hard budgets and validation.
- `Optimize`: inspect token/cost traces, waste drivers, cache reuse, and recommended savings actions.

The system is intentionally split into product lanes:

- `core-cli-sdk`: the release-defining surface
- `cloud-control-plane`: optional hosted coordination
- `ide`: VS Code wrapper over stable CLI commands
- `website-docs`: docs and product site
- `research`: theory and reproducibility corpus
- `labs-python`: separate experimental runtime lane

The root npm artifact ships only the CLI and TypeScript SDK entrypoints. Active code that does not ship in the root artifact is expected to sit behind an explicit app or package boundary with its own CI gate.

## Product Topology

```text
structured stores + registries
  Context/ + Iterations/ + agent-cognition-research/
           |
           v
core runtime and retrieval engine
  src/context-engine/ + src/runtime/ + src/shared/
           |
           v
stable public interfaces
  cad CLI + context-aware-development SDK
           |
     +-----+-------------------+
     |                         |
     v                         v
VS Code wrapper          Cloud control plane
context-ide/vscode/      cloud/apps/web + cloud/apps/worker

parallel but separate lanes
  website/                platform/              research/
  docs + marketing        experimental Python    generated paper + diagrams
                           runtime               from measured repo state
```

## Stable Public Interfaces

These interfaces should remain semver-compatible unless explicitly versioned:

- `cad` command groups and machine-readable JSON envelopes
- SDK exports from `src/cad-sdk/index.ts`
- local-agent staged run artifacts under `.cad/runs/`, including `run.json`, `trace.json`, `budget.json`, `retrieval.json`, `cache.json`, and `optimization.json`
- Cloud v3 contracts for active feature development

## Experimental Interfaces

These stay active, but are not part of the default support bar:

- kernel orchestration in `src/agent/kernel/`
- advanced autonomous agent path
- daemon-backed IDE behaviors
- Python labs runtime APIs under `platform/`

Experimental interfaces must be labeled as such in docs, help text, and UI affordances.

## Shipping Boundaries

### Root npm package

The published package is built from:

- `src/cli.ts`
- `src/cad-sdk/index.ts`

This is the canonical developer-facing artifact. It owns:

- retrieval
- bundle export/import
- task/session workflows
- the review-first local agent
- plugin loading and local runtime support

### Separate app/package boundaries

These remain active but do not define root package health:

- `cloud/apps/web/`
- `cloud/apps/worker/`
- `context-ide/vscode/`
- `website/`
- `platform/`

## Runtime Model

### Structured stores

The system stores durable developer memory in plain files:

- `Context/` for context units
- `Iterations/` for iteration records
- `agent-cognition-research/registries/` for goals, decisions, invariants, and component metadata

Those stores are validated by schemas and consumed by deterministic retrieval and packaging workflows.

### Research lane

The repository has two related but distinct research surfaces:

- `agent-cognition-research/` stores theory-facing registries and reproducibility inputs that participate in local retrieval and planning.
- `research/` stores generated case-study outputs, diagrams, and measured release snapshots derived from the current repository state.

This keeps production docs, reproducibility material, and generated research outputs visible without mixing them into the root npm artifact.

### Core runtime

The core runtime lives in `src/` and `packages/`. Key responsibilities:

- schema validation
- indexing and retrieval
- search and ranking
- bundle portability
- local run artifacts
- CLI command orchestration
- SDK export surface

### Local agent

The canonical v1 execution engine is the review-first local agent. It stages patches and evidence before apply.

- stable path: `src/agent/localAgent.ts`
- experimental path: `src/agent/kernel/` and the advanced autonomous agent modules

### Agent efficiency core

The shared agent-efficiency layer lives under `src/agent/efficiency/`.

It owns the additive token/cost model used across retrieval, the SDK, the local agent, and metrics:

- token estimation and chars-to-tokens conversion
- run profiling before execution
- cost estimation and budget status
- cache-effectiveness summaries
- waste attribution and optimization recommendations

This keeps token and cost reasoning out of duplicated point implementations such as standalone context-window heuristics.

### Run artifacts

Every local run now produces a versioned artifact set under `.cad/runs/<id>/`:

- `run.json`: compact run summary used by listings and metrics
- `evidence.json`: step-by-step run evidence
- `patch.diff`: staged patch for review/apply
- `trace.json`: full token/cost profile for the run
- `budget.json`: extracted run budget summary
- `retrieval.json`: retrieval selection/exclusion snapshot
- `cache.json`: cache hit/miss and reuse ratio snapshot
- `optimization.json`: waste attribution and recommended savings actions

Those artifacts are local-first and file-backed so the CLI/SDK lane does not require a database or hosted control plane.

### IDE

The IDE surface should stay thin:

- resolve the local `cad` executable
- invoke stable commands
- render structured results
- keep experimental daemon/proactive features behind explicit opt-in boundaries documented in `docs/DAEMON_PROTOCOL.md`

### Cloud

Cloud is an optional control plane, not a replacement for the local product:

- `cloud/apps/web/`: API, dashboard, auth, billing, project coordination
- `cloud/apps/worker/`: runner and scheduler background processing
- `cloud/openapi/`: versioned API contracts

New feature work targets Cloud v3. Older API surfaces stay compatibility-only.

## Release Engineering

The release model is lane-aware:

- one CI workflow covers all active surfaces
- one release/deploy workflow handles package gates, container gates, and deployment
- docs tests run by default
- `npm pack` install smoke is mandatory
- VS Code packaging, website build, cloud typecheck/tests, and Python labs smoke all have explicit gates

## File Ownership Model

The generated file inventory in `docs/FILE_INVENTORY.md` classifies every tracked file by:

- lane
- maturity
- shipped artifact
- CI gate
- owner
- edit policy
- release relevance

That inventory is the operational map for deciding whether a file is stable product code, optional lane code, generated output, or runtime state.

## Design Rules

1. The CLI is the single source of truth for workflow logic.
2. IDE and Cloud wrap or extend stable CLI contracts; they do not fork core behavior.
3. If a surface is active but not part of the root build, it must have its own boundary and CI gate.
4. Generated and runtime-owned files should be regenerated or produced by tooling, not hand-edited.
5. Experimental features remain visible, but they must be labeled and isolated from the default stable path.
