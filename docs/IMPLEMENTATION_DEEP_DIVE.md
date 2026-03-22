---
doc_id: DOC-IMPLEMENTATION-DEEP-DIVE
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
  - README.md
  - docs/ARCHITECTURE.md
  - docs/CLI_REFERENCE.md
  - docs/API_REFERENCE.md
  - docs/DEVELOPER_GUIDE.md
  - src/cli.ts
  - src/runtime/projectLayout.ts
  - src/cad-sdk/index.ts
  - src/context-engine/retrieval.ts
  - src/agent/runStore.ts
---

# Implementation Deep Dive

This guide is the high-detail map for engineers who need to understand how the current repository fits together at the code, runtime-state, and workflow levels.

It is intentionally more operational than `docs/ARCHITECTURE.md` and more narrative than `docs/FILE_INVENTORY.md`.

Use this document when you need answers to questions like:

- What is actually shipped in the root npm package?
- Which files define the stable CLI and SDK entrypoints?
- How does a `cad` command resolve the project root and stores?
- What is written under `.cad/` and which artifacts are disposable?
- Where should a new feature live so it does not blur stable and experimental surfaces?

## What This Repository Is Optimized For

The repository is large, but its current product center of gravity is narrow:

- primary product surface: the `cad` CLI plus the TypeScript SDK exported from `src/cad-sdk/index.ts`
- primary operating model: local-first, deterministic, file-backed workflows
- primary value loop: retrieve context, run a review-first local agent, inspect optimization data, then tighten the next run

Several other lanes are active in the same repository:

- `cloud/` for the optional hosted control plane
- `context-ide/vscode/` for the VS Code wrapper
- `website/` for the docs/marketing site
- `platform/` for the experimental Python runtime lane
- `agent-cognition-research/` and `research/` for theory, registries, reproducibility inputs, and generated outputs

The important engineering constraint is that active does not mean release-defining.
The root release bar is defined by the CLI/SDK lane first.

## Fast Reading Order

If you are new and want the shortest path to useful context, read in this order:

1. `README.md` for the product promise and the canonical localhost flow
2. `docs/ARCHITECTURE.md` for the lane model and stable-vs-experimental boundaries
3. this document for concrete code paths, runtime state, and extension guidance
4. `docs/CLI_REFERENCE.md` for exact command syntax
5. `docs/API_REFERENCE.md` for the supported SDK surface
6. `docs/DEVELOPER_GUIDE.md` for local verification and contribution workflow

## Repository Topology

The repository is easier to reason about when you separate it into product lanes instead of reading it as one flat monolith.

| Path | Role in the system | Stability expectation | Typical edits |
| --- | --- | --- | --- |
| `src/` | Root CLI/SDK implementation and local runtime | highest for shipped surfaces | feature work, fixes, stable workflow changes |
| `packages/contracts` | shared contracts that ship with the root package | high | contract additions, export-safe type changes |
| `packages/core-engine` | reusable engine helpers | high | graph/core support logic |
| `packages/orchestration` | reusable orchestration helpers | medium-high | orchestration internals used by shipped flows |
| `packages/plugins` | plugin manifest/runtime support | high | plugin contract/runtime updates |
| `packages/adapters/*` | integration adapters | medium | adapter-specific bridge logic |
| `cloud/apps/web` | optional hosted web app/control plane | separate lane | cloud-only work |
| `cloud/apps/worker` | background worker lane | separate lane | jobs, schedulers, cloud processing |
| `context-ide/vscode` | VS Code extension wrapper over CLI | thin wrapper expected | commands, UX integration, shell-out behavior |
| `website/` | docs site and marketing surface | separate lane | docs site UI/content pipeline |
| `platform/` | experimental Python lane | experimental | labs/runtime experiments |
| `Context/` | persistent context-unit store | operational data | add or revise context units |
| `Iterations/` | persistent iteration memory | operational data | add or revise iteration records |
| `agent-cognition-research/registries` | persistent goals, decisions, invariants, components | operational data | update live registries |
| `docs/` | narrative documentation and generated references | governed active docs | docs updates, generated docs refresh |
| `schemas/` | JSON schemas for contracts/docs metadata | high | schema updates tied to code/docs changes |
| `scripts/` | build, docs, release, and verification tooling | high | automation, generation, checks |

## Stable Entry Points

The root package advertises one binary and one import surface:

- npm binary: `cad` -> `dist/cli.js`
- SDK export root: `context-aware-development` -> `dist/cad-sdk/index.js`

The corresponding source entrypoints are:

- `src/cli.ts`
- `src/cad-sdk/index.ts`

This matters because not every file under `src/` is part of the same support promise.
The safe default is:

- if a change affects `src/cli.ts`, a CLI command module, or a type/function re-exported by `src/cad-sdk/index.ts`, treat it as a public-surface change
- if a change only affects experimental modules not wired into those entrypoints, document the experimental status clearly and keep the behavior isolated

## CLI Bootstrap In Detail

The CLI root is intentionally thin. `src/cli.ts` is mostly composition and runtime setup, not business logic.

The bootstrap sequence is:

1. Read the package version from `package.json` at runtime via `readPackageVersion()`.
2. Build a Commander program in `createProgram()`.
3. Register root options:
   - `--project-root <path>`
   - `--cache-policy <policy>`
4. Install a `preAction` hook that resolves `CAD_CACHE_POLICY` through `resolveCachePolicy()`.
5. Attach command groups from `src/cli/*Commands.ts`.
6. Add a root `check` shortcut that delegates to `cad inv check`.
7. If run directly, call `runCli(process.argv)` and render CLI-shaped errors through `toCliError()` and `writeCliError()`.

Operational details that matter during debugging:

- `CAD_LOG_STDERR` defaults to `1`, which keeps command output on stdout and logs on stderr
- `CAD_DEBUG=1` includes stack traces for uncaught CLI failures
- the CLI is published as a Node 20+ entrypoint, so Node-version-specific behavior should be checked against the package engine constraint

## Command Composition Map

The root program wires command families from individual modules. That file list is the fastest way to see the public surface area.

| Source file | Command family | What it is for |
| --- | --- | --- |
| `src/cli/contextCommands.ts` | `cad ctx ...` | context validation, indexing, retrieval, packaging, tuning |
| `src/cli/goalCommands.ts` | `cad goal ...` | goal registry workflows |
| `src/cli/decisionCommands.ts` | `cad dec ...` | decision history workflows |
| `src/cli/invariantCommands.ts` | `cad inv ...` | invariant validation and checks |
| `src/cli/componentCommands.ts` | `cad comp ...` | component registry validation and graph-aware workflows |
| `src/cli/iterationCommands.ts` | `cad iter ...` | iteration memory workflows |
| `src/cli/metricsCommands.ts` | `cad metrics ...` | aggregated local metrics and summaries |
| `src/cli/bundleCommands.ts` | `cad bundle ...` | import/export/share of portable state |
| `src/cli/perfCommands.ts` | `cad perf ...` | performance bench flows |
| `src/cli/taskCommands.ts` | `cad task ...` | task session lifecycle |
| `src/cli/planCommands.ts` | `cad plan ...` | planning/task-structure outputs |
| `src/cli/leasesCommands.ts` | `cad leases ...` | local coordination leases |
| `src/cli/initCommands.ts` | `cad init ...` | workspace/bootstrap setup |
| `src/cli/opsCommands.ts` | `cad ops ...` | operational and maintainer workflows |
| `src/cli/graphCommands.ts` | `cad graph ...` | graph generation and related analysis |
| `src/cli/supportCommands.ts` | `cad support ...` | support/diagnostic helpers |
| `src/cli/gateCommands.ts` | `cad gate ...` | policy or gating workflows |
| `src/cli/cloudCommands.ts` | `cad cloud ...` | optional cloud control-plane workflows |
| `src/cli/agentCommands.ts` | `cad agent ...` | local agent profile/run/apply/eval flows |
| `src/cli/runCommands.ts` | `cad run ...` | run-oriented workflows outside the main agent path |
| `src/cli/usageCommands.ts` | `cad usage ...` | usage visibility/reporting |
| `src/cli/billingCommands.ts` | `cad billing ...` | billing-related workflows |
| `src/cli/pluginsCommands.ts` | `cad plugins ...` | plugin runtime/install/list flows |
| `src/cli/adminCommands.ts` | `cad admin ...` | admin/maintenance actions |
| `src/cli/costCommands.ts` | `cad cost ...` | cost and budget inspection |
| `src/cli/optimizeCommands.ts` | `cad optimize ...` | waste analysis and optimization queue/report flows |
| `src/cli/workflowCommands.ts` | `cad workflow ...` | workflow automation helpers |
| `src/cli/localCommands.ts` | `cad local ...` | local stack lifecycle |
| `src/cli/runnerCommands.ts` | `cad runner ...` | runner-related workflows |
| `src/cli/daemonCli.ts` | `cad daemon ...` | daemon protocol/process controls |
| `src/cli/doctorCommands.ts` | `cad doctor ...` | health diagnosis |
| `src/cli/demoCommands.ts` | `cad demo ...` | demo seed/setup helpers |
| `src/cli/ingestCommands.ts` | `cad ingest ...` | data/session ingestion |
| `src/cli/uiCommands.ts` | `cad ui ...` | local UI rendering/open flows |

When adding a new command, prefer following the same pattern:

- keep parsing/help text in the CLI module
- move storage, retrieval, validation, and mutation logic into domain modules under `src/`
- keep JSON envelopes and machine-readable output stable once exposed

## Project Root Resolution And Store Discovery

One of the most important runtime helpers is `src/runtime/projectLayout.ts`.
It prevents CLI behavior from changing based only on the caller's current directory.

Project root resolution order is:

1. `--project-root <path>`
2. `CAD_PROJECT_ROOT`
3. walk upward until `.cad/project.json` is found
4. fall back to the current working directory

The manifest itself is defined in `src/runtime/projectManifest.ts`.
By default it points to:

- context store: `Context`
- iteration store: `Iterations`
- registries store: `agent-cognition-research/registries`

Implications:

- commands can be run from nested directories inside a project and still resolve the same logical workspace
- alternative layouts are possible by changing `.cad/project.json`
- features that need store paths should use `resolveProjectLayout()` instead of duplicating path logic

## Runtime State Under `.cad/`

ContextOS is local-first and file-backed, so a large part of "how the system works" is encoded in the runtime files it writes.

This is the practical mental model for `.cad/`:

| Path | Owner | Meaning | Edit policy |
| --- | --- | --- | --- |
| `.cad/project.json` | project layout runtime | project-root marker and store-path manifest | generated or intentionally edited with care |
| `.cad/runs/<run-id>/run.json` | local agent run store | compact run summary | runtime-owned |
| `.cad/runs/<run-id>/evidence.json` | local agent run store | structured execution evidence | runtime-owned |
| `.cad/runs/<run-id>/patch.diff` | local agent run store | staged patch output | runtime-owned |
| `.cad/runs/<run-id>/trace.json` | local agent run store | token/cost trace | runtime-owned |
| `.cad/runs/<run-id>/budget.json` | local agent run store | extracted budget summary | runtime-owned |
| `.cad/runs/<run-id>/retrieval.json` | local agent run store | retrieval selection/exclusion snapshot | runtime-owned |
| `.cad/runs/<run-id>/cache.json` | local agent run store | cache hit/miss view | runtime-owned |
| `.cad/runs/<run-id>/optimization.json` | local agent run store | waste attribution and recommendations | runtime-owned |
| `.cad/runs/<run-id>/events.jsonl` | local agent run store | append-only run events | runtime-owned |
| `.cad/runs/<run-id>/cancel` | local agent run store | cancel token file | runtime-owned |
| `.cad/cache/context/*.json` | context cache runtime | derived retrieval and semsearch caches | disposable, safe to regenerate |
| `.cad/task-sessions/*.json` | task session runtime | persistent work-in-progress/completion records | runtime-owned |
| `.cad/analytics/events.jsonl` | productivity runtime | append-only productivity events | runtime-owned |
| `.cad/leases/*.json` | lease runtime | local coordination records | runtime-owned |

Two practical rules follow from this:

1. `runs`, `task-sessions`, `analytics`, and `leases` are operational history and should usually be inspected rather than edited.
2. `cache/context` is an optimization layer and can be cleared or regenerated without losing source-of-truth state.

## Retrieval Flow In Detail

The central retrieval primitive is `buildContextPackage()` in `src/context-engine/retrieval.ts`.
That file is large because it contains the ranking and budgeting logic that many product surfaces depend on.

Conceptually, retrieval does the following:

1. Accept context units plus optional task text, goals, component anchors, and budget settings.
2. Normalize strategy and defaults.
3. Build or reuse corpus caches:
   - haystacks
   - token document frequencies
   - related graph
   - cost estimates by unit
   - postings indexes
4. Infer task tokens and task phrases.
5. Score units using multiple signal families:
   - core type / broad applicability
   - goal linkage
   - component linkage
   - task-token and task-phrase matches
   - related-unit propagation
   - hybrid/adaptive boosts
   - optional acceptance-model priors
6. Penalize generic or weakly matched candidates when stronger task-focused matches exist.
7. Sort candidates by score.
8. Apply budget and max-unit caps.
9. Return a package with selected units plus optional diagnostics and explanations.

Supported retrieval strategies are:

- `legacy`
- `hybrid-v2`
- `adaptive-v1`
- `adaptive-v2`

The main engineering point is that retrieval is not a simple search endpoint.
It is a deterministic selection pipeline with explicit budgets, diagnostics, and exclusion accounting.

## Context Cache Model

`src/runtime/contextCache.ts` defines persistent retrieval/search caches under `.cad/cache/context`.

There are two main cache families:

- retrieval corpus cache: `retrieval-corpus.v3.<scope>.<key>.json`
- semsearch embedding cache: `semsearch-embeddings.v1.<dims>.<scope>.<key>.json`

Where:

- `<scope>` is `active` or `all`
- `<key>` is derived from store fingerprints

Important operational properties:

- caches are keyed by store fingerprints, not by ad hoc timestamps
- cache writes honor the resolved cache policy
- read-only cache mode refuses cache mutation and deletion
- cache files are safe to delete because they are derived from source stores
- cache status helpers report existence, version, generation time, and unit counts

When documenting or debugging retrieval performance, separate:

- correctness issues in `src/context-engine/retrieval.ts` and store content
- acceleration issues in `src/runtime/contextCache.ts`

## Local Agent Run Lifecycle

The review-first local agent path is one of the core v1 product flows.

The useful code-level mental model is:

1. a CLI command under `src/cli/agentCommands.ts` gathers request options
2. runtime/store helpers resolve project layout and budgets
3. the local agent path stages work and collects evidence
4. `src/agent/runStore.ts` writes the run summary and per-run artifacts under `.cad/runs/<id>/`
5. downstream commands inspect, diff, list, cancel, or apply the run

`src/agent/runStore.ts` is the authoritative artifact writer for local runs.
It defines the currently supported artifact kinds:

- `patch.diff`
- `evidence.json`
- `run.json`
- `trace.json`
- `budget.json`
- `retrieval.json`
- `cache.json`
- `optimization.json`

Lifecycle helpers in that file also cover:

- create/ensure run directories
- append run events to `events.jsonl`
- write and clear cancel tokens
- heartbeat updates
- stale-run detection and automatic transition to `stale`
- listing runs in descending creation order

If you extend the local-agent flow, this is one of the first files that should stay internally consistent with the CLI, docs, and tests.

## Task Sessions And Productivity Analytics

Task sessions are a separate concept from local runs.

Local runs describe agent execution artifacts.
Task sessions describe a broader unit of developer work and can exist even when there is no local-agent run.

`src/runtime/taskSession.ts` stores:

- one JSON file per session under `.cad/task-sessions/`
- append-only analytics events under `.cad/analytics/events.jsonl`

A task session connects:

- task text
- retrieval strategy
- active goal ids
- context package ids
- checkpoint history
- decisions made
- context created or updated
- optional plan summary and protocol events

This separation is useful:

- task sessions capture longitudinal workflow state
- local runs capture execution-specific artifacts

Do not collapse those two storage models unless you are deliberately redesigning the product contract.

## Lease Model

`src/runtime/leases.ts` implements simple local coordination using file-backed leases under `.cad/leases`.

Current lease resource types are:

- `task_session`
- `iteration`

The implementation is intentionally small:

- one JSON file per leased resource
- directory-level lock for mutation
- deterministic lease ids
- explicit acquire/list/release helpers

This is not a general distributed lock manager.
It is a local-first coordination primitive for avoiding accidental overlap across tooling flows in the same workspace.

## SDK Export Surface

`src/cad-sdk/index.ts` is the public export registry for the TypeScript SDK.
Treat it as the canonical map of what downstream code can import without shelling out to the CLI.

The export groups currently include:

- context provider APIs
- agent runner APIs
- plugin runtime APIs
- context store and retrieval functions
- agent efficiency and trace types
- agent session telemetry helpers
- semantic search and context suggestion helpers
- retrieval eval and retrieval tuning helpers
- cognition/planning helpers
- store classes for goals, decisions, invariants, components, and iterations
- metrics, feedback, task-session, and lease helpers
- bundle schemas and diff helpers
- project layout and cache helpers
- goal doctor helpers

There are also explicit experimental exports, such as:

- `CadAgent`
- cognition graph helpers
- acceptance-model helpers
- HTN planner helpers

When deciding whether an addition belongs in the SDK:

- add it if programmatic consumers need it and the contract is stable enough to support
- keep it out if it is a private helper or an unstable implementation detail
- label experimental exports in docs and comments if their evolution rate is higher than the stable surface

## Where Common Changes Should Go

Use the following routing rules before you start coding.

| Change you want | Preferred location |
| --- | --- |
| Add a new CLI flag or command | `src/cli/*Commands.ts`, with logic pushed down into domain modules |
| Change context-unit validation | `src/context-engine/*Schema.ts` and related parsing/store files |
| Tune retrieval scoring | `src/context-engine/retrieval.ts` plus eval docs/tests |
| Change on-disk run artifacts | `src/agent/runStore.ts`, CLI consumers, docs, tests |
| Add programmatic API for existing logic | `src/cad-sdk/index.ts` plus API docs |
| Change project-root discovery or workspace layout | `src/runtime/projectLayout.ts` and `src/runtime/projectManifest.ts` |
| Change local runtime caches | `src/runtime/contextCache.ts` and related cache/status consumers |
| Add cloud-only behavior | `cloud/apps/web` or `cloud/apps/worker`, not the root CLI by default |
| Add VS Code integration | `context-ide/vscode`, preferably by reusing an existing stable CLI command |
| Add docs-generation or verification behavior | `scripts/docs/*` plus docs governance references |

## Safe Editing Rules

The codebase becomes much easier to work with when you classify files correctly before editing them.

### Usually safe to edit directly

- source files under `src/`
- source files under `packages/*/src`
- narrative docs under `docs/` outside generated blocks
- tests under `test/`
- generation scripts under `scripts/`

### Usually regenerate instead of hand-edit

- `dist/`
- generated docs sections bounded by `<!-- BEGIN GENERATED:... -->`
- generated indexes and inventories
- derived cache artifacts under `.cad/cache/`

### Usually inspect, not manually rewrite

- local run artifacts under `.cad/runs/`
- task session files under `.cad/task-sessions/`
- analytics event logs
- lease files

## Verification By Change Type

The repository is large enough that "run everything" is not always the best first move.
Use the smallest correct verification set, then widen if the change touches public behavior.

### Docs-only changes

```powershell
npm run docs:check
```

### Stable CLI/SDK changes

```powershell
npm run build
node dist/cli.js check
npm test
npm run docs:check
```

### Retrieval changes

```powershell
npm run build
npm test
npm run ctx:eval:all
```

### Local-agent/run-artifact changes

```powershell
npm run build
npm test
node dist/cli.js agent local eval --suite docs/eval/suites/agent-local-smoke.yml --json
```

### Release-confidence pass

```powershell
npm run local:verify
```

## A Practical Mental Model For New Contributors

If the repository feels too wide, narrow it to this loop:

1. `src/cli.ts` tells you what the public command surface is.
2. `src/runtime/projectLayout.ts` tells you how the workspace is discovered.
3. `src/context-engine/retrieval.ts` tells you how context is selected.
4. `src/agent/runStore.ts` tells you how local run artifacts are persisted.
5. `src/cad-sdk/index.ts` tells you what is public for programmatic consumers.

That set of files will not teach every subsystem, but it will teach the product spine.

## Related Documents

- `docs/ARCHITECTURE.md` for the lane model and shipping boundaries
- `docs/CLI_REFERENCE.md` for exact command syntax
- `docs/API_REFERENCE.md` for the SDK reference surface
- `docs/DEVELOPER_GUIDE.md` for local workflow and contribution steps
- `docs/SCHEMA_REFERENCE.md` for store and data contracts
- `docs/LOCAL_AGENT_WALKTHROUGH.md` for the user-facing local-agent flow
- `docs/TOKEN_INTELLIGENCE.md` for budget and optimization framing
