# Architecture (ContextOS / cad)

## Executive Summary

ContextOS is a **local-first cognitive infrastructure** for agentic software development.
It stores and validates “decision-shaping memory” (context units, goals, decisions, invariants, components, iterations)
as plain text (Markdown + YAML), and provides a CLI (`cad`) and SDK (`cad-sdk`) for:

- validation,
- indexing,
- retrieval (budgeted “context packages”),
- search (full-text and deterministic hashed-vector similarity),
- observability (metrics),
- portable sharing (bundle export/import).

This repository contains research framing under `agent-cognition-research/` and a working MVP implementation under `src/`.

## System Boundaries (What ContextOS is / is not)

**In scope (current repo):**

- File-backed structured stores (Markdown/YAML) with strict schema validation.
- CLI workflows for CRUD, validation, indexing, retrieval, export/import.
- Deterministic “semantic-ish” search using hashed embeddings (feature hashing).
- A thin VS Code extension scaffold that shells out to `cad`.

**Out of scope (current repo):**

- Cloud sync / multi-user collaboration.
- Hosted services and remote vector databases.
- Model training pipelines.
- Authentication/authorization for a server (there is no server).

## High-Level Diagram

```text
                 ┌────────────────────────────────────────┐
                 │  agent-cognition-research/ (theory)     │
                 │  core-concepts / protocols / research   │
                 │  registries (goals/decisions/etc)       │
                 └────────────────────────────────────────┘
                                   │
                                   │ (Markdown + YAML)
                                   v
┌─────────────────────────┐   ┌─────────────────────────────┐
│ Context/ (ContextStore) │   │ agent-cognition-research/     │
│ - seed_context.md       │   │ registries/*.md (YAML fences) │
│ - units/CTX-*.md        │   └─────────────────────────────┘
└─────────────────────────┘                 │
               │                             │
               │                             │
               ├───────────────┐             │
               v               v             v
     ┌────────────────┐  ┌──────────────┐  ┌──────────────────┐
     │ Retrieval       │  │ Search       │  │ Validation        │
     │ buildContext... │  │ semsearch    │  │ (zod schemas)     │
     └────────────────┘  └──────────────┘  └──────────────────┘
               │               │             │
               └──────┬────────┴──────┬──────┘
                      v               v
                ┌──────────────────────────┐
                │ CLI (cad) + SDK (cad-sdk)│
                │ - commands (commander)   │
                │ - stores + helpers       │
                └──────────────────────────┘
                      │
                      │ (shell out)
                      v
            ┌──────────────────────────┐
            │ context-ide/vscode/       │
            │ (VS Code extension)       │
            └──────────────────────────┘
```

## Runtime Components (Code-Level)

### CLI entrypoint

- `src/cli.ts` — defines the `cad` command and registers subcommands.
  - uses `commander` for argument parsing and help output.

### Stores (file-backed, schema-validated)

**Context**

- `src/context-engine/contextStore.ts` — reads/writes context units under `Context/`.
- `src/context-engine/contextUnitSchema.ts` — Zod schema for context units.
- `schemas/context-unit.schema.json` — JSON Schema artifact (useful for editor validation).

**Goals**

- `src/goal-tracker/goalStore.ts` and `src/goal-tracker/goalSchema.ts`
- storage: `agent-cognition-research/registries/goals_registry.md`
  - YAML list inside a code fence under heading `## Current Goals`.
  - invariant: hierarchy checks (primary goal requirements + cycle detection).

**Decisions**

- `src/decision-recorder/decisionHistoryStore.ts` and `src/decision-recorder/decisionSchema.ts`
- storage: `agent-cognition-research/registries/decision_history.md`
  - YAML list in code fence under heading `## Current Decision History`.

**Invariants**

- `src/invariant-guardian/invariantStore.ts` and `src/invariant-guardian/invariantSchema.ts`
- storage: `agent-cognition-research/registries/invariants_registry.md`
  - YAML list in code fence under heading `## Current Invariants`.

**Components**

- `src/component-registry/componentStore.ts` and `src/component-registry/componentSchema.ts`
- storage: `agent-cognition-research/registries/component_registry.md`
  - three YAML-list sections:
    - `### Active Components`
    - `### Proposed Components`
    - `### Deprecated Components`
  - invariants:
    - ID uniqueness,
    - bidirectional dependency/dependent consistency,
    - “stable depends on stable/frozen”.

**Iterations**

- `src/iteration-memory/iterationStore.ts` and `src/iteration-memory/iterationSchema.ts`
- storage: `Iterations/units/ITER-XXX.md` (YAML doc), and generated `Iterations/index.md`
  - invariant: at most one `in_progress` record.
  - optional git snapshot capture via `src/shared/git.ts`.

### Retrieval and Search

**Budgeted context packaging**

- `src/context-engine/retrieval.ts` exports `buildContextPackage()`.
- It selects relevant context units across “layers”:
  1. core types + broad applies_to,
  2. goal-related and component-anchored units,
  3. task token match,
  4. expansion along `related` links.
- It enforces a **character budget** measured as YAML size.

**Semantic-ish search**

- `src/context-engine/semanticSearch.ts` exports `semanticSearchContextUnits()`.
- It uses:
  - tokenization,
  - feature hashing with deterministic FNV-1a 32-bit hashing,
  - cosine-like similarity via dot product of normalized hashed vectors.
- There is no model training, no external API calls.

### Observability

- `src/analytics/metrics.ts` exports `computeMetricsSummary()` used by:
  - `cad metrics` (`src/cli/metricsCommands.ts`)
- It computes counts and warnings such as:
  - overdue context reviews,
  - active goals missing related_context,
  - status distributions.

### Portable sharing (“Bundles”)

- `src/bundle/bundleSchema.ts` defines `CadBundleSchema` and `stableStringify()`.
- `cad bundle export/import` (`src/cli/bundleCommands.ts`) supports:
  - export of local stores to a JSON bundle,
  - non-destructive import: adds missing items, detects conflicts by stable normalization.

### SDK (programmatic API)

- `src/cad-sdk/contextProvider.ts` implements `ContextProvider`.
  - It mirrors `cad ctx package` logic for programmatic use.
- `src/cad-sdk/index.ts` re-exports:
  - stores, retrieval, search, metrics, bundle schema helpers.

### IDE Integration (VS Code)

- `context-ide/vscode/src/extension.ts`:
  - resolves `cad` location (configured vs `dist/cli.js` vs `node_modules/.bin`),
  - shells out to `cad` and renders results inside VS Code.

## Data Flow Details

### 1) Validation flow (`cad ... validate`, `cad check`)

1. Read Markdown/YAML from the relevant store.
2. Parse YAML and validate with Zod schemas.
3. Run store-specific invariant checks:
   - goal hierarchy consistency,
   - component dependency consistency,
   - iteration “single in_progress” rule,
   - index drift checks (Context/index.md and Iterations/index.md).

### 2) Index generation flow

`cad ctx index`:

- reads all context units under `Context/` (excluding `index.md` and `README.md`),
- regenerates `Context/index.md` as a table of units, file locations, and last review date.

`cad iter index`:

- reads `Iterations/units/*.md`,
- regenerates `Iterations/index.md` as a table of iteration records.

### 3) Retrieval flow (`cad ctx package`)

Inputs:

- task string (optional),
- anchors: goals (explicit or active goals), components, related links,
- parameters: layer depth, character budget, max units.

Output:

- a “context package” with chosen units, selection reasons, and budget use.

## Deployment Surfaces (Current and Intended)

Current:

- CLI is built with `tsc` into `dist/` and invoked as `node dist/cli.js ...`.
- VS Code extension is built with `tsc` into `context-ide/vscode/out/`.

Intended (productization path):

- publish CLI + SDK as an npm package (requires license + metadata updates),
- package VS Code extension for Marketplace distribution (requires publishing tooling and policy).

## Design Rationale (Why these choices)

The implementation intentionally prefers:

- **local-first** operation (no network access required),
- **git-friendly** storage (plain text registries),
- **strict validation** (schema-checked data is the foundation of trustworthy retrieval),
- **thin IDE integration** (IDE shells out to CLI to avoid logic drift).

For deeper theory and research framing, see:

- `agent-cognition-research/core-concepts/`
- `agent-cognition-research/protocols/`
- `agent-cognition-research/research/`
