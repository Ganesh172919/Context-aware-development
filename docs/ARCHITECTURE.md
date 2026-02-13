---
doc_id: DOC-ARCHITECTURE
owner: ContextOS Maintainers
audience:
  - engineer
  - maintainer
status: active
last_verified: 2026-02-11
review_cycle_days: 30
source_of_truth: narrative
depends_on: []
---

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
- `src/component-registry/componentIntelligence.ts`
- storage: `agent-cognition-research/registries/component_registry.md`
  - three YAML-list sections:
    - `### Active Components`
    - `### Proposed Components`
    - `### Deprecated Components`
  - invariants:
    - ID uniqueness,
    - bidirectional dependency/dependent consistency,
    - stable components depend only on stable/frozen components,
    - registry coverage against detected repo modules (`cad comp audit` / `cad check`).
  - dependency graph rendering:
    - `cad comp graph --format mermaid` (or `--format json`).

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
   - iteration single in_progress rule,
   - iteration cross-store link integrity (goal/decision/component/context IDs),
   - component registry coverage (INV-003),
   - core module boundary checks for architectural separation,
   - index drift checks (Context/index.md and Iterations/index.md).

### 2) Index generation flow

`cad ctx index`:

- reads all context units under `Context/` (excluding `index.md` and `README.md`),
- regenerates `Context/index.md` as a table of units, file locations, and last review date.

`cad iter index`:

- reads `Iterations/units/*.md`,
- regenerates `Iterations/index.md` as a table of iteration records.

### 3) Store snapshot caching (runtime)

Some read-heavy workflows benefit from caching a parsed snapshot of local stores:

- implementation: `src/runtime/storeCache.ts` (`loadStoreSnapshot()`)
- cache file: `.cad/cache/store-snapshot.json`

Fingerprint strategies (effective behavior):

- `CAD_FINGERPRINT_STRATEGY=auto` (default)
  - uses **git-tree** fingerprints when git is available and the working tree is clean,
  - otherwise falls back to **stat** fingerprints (path + size + mtime).
- `CAD_FINGERPRINT_STRATEGY=git-tree` attempts git-tree but falls back to stat when unavailable/dirty.
- `CAD_FINGERPRINT_STRATEGY=stat` always uses stat fingerprints.

Incremental refresh (best-effort):

- stat -> stat: uses a file-index to re-parse only changed files by comparing fingerprints.
- git-tree -> dirty stat: uses `git status --porcelain` to refresh only changed paths.
- git-tree head -> head: uses `git diff --name-only <old> <new> -- <store roots>` to refresh only changed paths.
- on any failure, it falls back to a full refresh.

Cache write policy:

- `CAD_CACHE_POLICY=read-only` (or `cad --cache-policy read-only`) prevents writing `.cad/cache/**` artifacts.

### 4) Retrieval flow (`cad ctx package`)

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

## Theory -> Store -> Command -> Governance Flow

ContextOS documentation and runtime behavior align through a four-stage chain:

1. Theory: `agent-cognition-research/` defines concepts and protocols.
2. Store/schema: `Context/`, `Iterations/`, and registries are validated by `src/*Schema.ts`.
3. Command/runtime: `cad` CLI and `cad-sdk` execute deterministic workflows.
4. Governance: CI, reproducibility checks, eval baselines, and docs-system controls enforce drift resistance.

```text
Research concept
  -> schema + storage contract
    -> CLI/SDK operation
      -> tests + CI + release gates
        -> docs and traceability evidence
```

## Deterministic Dataflow: `ctx suggest`

```text
Git state (status/diff/since)
  -> change signal snapshot (`changeSignals.ts`)
    -> suggestion candidates (`contextSuggestion.ts`)
      -> local store `.cad/suggestions/*.json`
        -> explicit user action
          - apply: writes Context unit via normal context store flow
          - dismiss: updates suggestion resolution only
```

Properties:

- no automatic `Context/` mutation;
- deterministic ordering and duplicate suppression;
- explicit lifecycle states: `open|applied|dismissed`.

## Deterministic Dataflow: Feedback and Tuning

```text
`cad ctx feedback add`
  -> validate input (`feedbackStore.ts`)
    -> append JSONL event (`.cad/feedback/events.jsonl`)
      -> `cad ctx tune --feedback-file ...`
        -> deterministic candidate scoring + rationale deltas
```

Properties:

- append-only local feedback store;
- overlap/dup checks on accepted/rejected IDs;
- deterministic tie-break and ranking behavior.

## Deterministic Dataflow: `ctx doctor`

```text
Context units + repository references
  -> quality heuristics (`contextDoctor.ts`)
    -> findings (`sparse_signal|weak_related_links|stale_evidence_reference|overlong_statement`)
      -> actionable CLI/JSON report
```

## Retrieval Strategy Flow (`legacy` vs `hybrid-v2`)

```text
Input task + anchors + profile
  -> strategy select (default `legacy`, opt-in `hybrid-v2`)
    -> layered scoring core
      -> optional hybrid boosts
         - lexical rarity
         - related graph proximity
    -> budget/max-unit constraints
      -> package output + optional diagnostics
```

## Evaluation Loop Flow

```text
Suite YAML + profile(s)
  -> `cad ctx eval`
    -> report JSON (`docs/eval/latest/*.json`)
      -> regression script vs committed baseline
         -> CI gate pass/fail
```

Related controls:

- core: `docs/eval/baselines/retrieval-baseline.json`
- solo: `docs/eval/baselines/retrieval-solo-baseline.json`
- check script: `scripts/check-retrieval-regression.mjs`

## Cognition & Planning Layer (v1)

The architecture now includes an explicit cognition/planning layer above canonical stores:

- typed cognition graph:
  - module: `src/cognition/graph.ts`
  - CLI: `cad graph build|stats|neighbors`
- probabilistic feedback model:
  - module: `src/cognition/acceptanceModel.ts`
  - retrieval strategy integration: `adaptive-v2`
  - model artifacts: `.cad/models/acceptance-model.<fingerprint>.json`
- deterministic planner:
  - module: `src/planning/htnPlanner.ts`
  - CLI: `cad plan task`
  - task-session integration: plan summaries + protocol events

These features remain local-first and deterministic by default.

## Runtime Coordination (v1)

Runtime stores under `.cad/` are treated as multi-agent coordination surfaces:

- cross-process lock wrapper: `src/shared/fileLock.ts`
- protected runtime writers:
  - feedback store
  - task sessions / analytics events
  - suggestions
  - derived caches
- bundle runtime merge (schema v2):
  - `cad bundle export --include-runtime`
  - `cad bundle import --merge-runtime`
- leases:
  - storage: `.cad/leases/*.json`
  - CLI: `cad leases list|release`

## Documentation-System Governance Integration

Architecture governance now includes docs-system controls:

- generated reference blocks (`CLI_REFERENCE`, `API_REFERENCE`, `SCHEMA_REFERENCE`),
- link/anchor/frontmatter/traceability checks,
- baseline + scorecard artifacts under `docs/ops/`.

References:

- `docs/DOCS_STANDARDS.md`
- `docs/DOCS_GOVERNANCE.md`
- `docs/traceability/TRACEABILITY_MATRIX.md`

---

## Learning Notes (Added)

### A plain-ASCII high-level view (encoding-safe)

Some terminals/editors render box-drawing characters inconsistently. This is the same architecture in plain ASCII:

```text
  [Markdown/YAML stores]
      |
      | validate / index / retrieve
      v
  [CLI: cad]  <->  [SDK: ContextProvider]
      |
      | evidence / gates / regressions
      v
  [CI + local verify + docs gates]
```

### “Follow the code” for one concrete command

If you want to understand the system by tracing one path, `cad ctx package` is a good choice:

1. CLI surface: `src/cli/contextCommands.ts` (flags, output formats, error handling)
2. Retrieval selection: `src/context-engine/retrieval.ts` (layering, scoring, budgets)
3. Context parsing/IO: `src/context-engine/io.ts` + `src/context-engine/contextStore.ts`
4. Determinism helpers: token canonicalization + tie-break rules in retrieval/search modules
5. Tests: `test/contextPackage.test.ts` (expected behavior) + eval suites under `docs/eval/`

This trace is useful because it touches the core contracts: store format, validation, deterministic ranking, and packaging budgets.

### Where determinism is intentionally enforced

When youâ€™re making changes, ask “could this introduce non-determinism?” Common culprits:

- relying on filesystem iteration order without sorting,
- using current time in output (unless itâ€™s explicitly a generated_at field),
- using random values without a seeded PRNG,
- using platform-dependent path separators without normalizing (`/` vs `\\`).

### Extension points (safe places to evolve the system)

If you want to add capability without destabilizing invariants, these tend to be safer:

- add new CLI flags that are additive and default to existing behavior,
- add new eval suites/cases and keep old baselines unless you intend a behavior shift,
- add new derived metrics (additive fields) rather than redefining existing ones,
- add new “doctor” heuristics with severity levels (warn first, gate later).
