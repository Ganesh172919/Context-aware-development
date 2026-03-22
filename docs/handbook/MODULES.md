---
doc_id: DOC-HANDBOOK-MODULES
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
  - docs/handbook/ARCHITECTURE.md
  - src/cli.ts
  - src/cad-sdk/index.ts
  - src/context-engine/retrieval.ts
  - src/runtime/projectLayout.ts
  - src/agent/runStore.ts
---

# Module Documentation

This section breaks the repository into the modules that matter when you are reading, debugging, or extending the system.

## Repository Map At A Glance

| Area | Primary paths | Responsibility | Main consumers |
| --- | --- | --- | --- |
| Public CLI | `src/cli.ts`, `src/cli/*` | User-facing command surface and argument parsing. | Developers, VS Code extension, automation wrappers. |
| Retrieval | `src/context-engine/` | Context loading, retrieval, semsearch, eval, tuning, suggestions. | CLI, SDK, local-agent runs. |
| Runtime | `src/runtime/` | Project discovery, caches, task sessions, leases, doctor, feedback. | CLI, SDK, local stack, tests. |
| Local agent | `src/agent/` | Review-first agent execution, provider calls, safety, run artifacts. | `cad agent`, `AgentRunner`, optimization workflows. |
| SDK | `src/cad-sdk/` | Stable programmatic API over core features. | Node/TypeScript integrators. |
| Domain stores | `src/goal-tracker/`, `src/decision-recorder/`, `src/invariant-guardian/`, `src/component-registry/`, `src/iteration-memory/` | Structured project memory outside the core context store. | Retrieval, governance, analytics, planning. |
| Internal workspaces | `packages/*` | Reusable contracts, engines, orchestration, plugins, adapters. | Root package, cloud apps, future integrations. |
| Local stack and cloud | `src/local/`, `src/cloud/`, `src/runner/`, `cloud/apps/*` | Optional web/worker/runner orchestration and hosted control plane. | Cloud workflows and local stack users. |
| Tooling and docs | `scripts/`, `docs/`, `test/`, `website/` | Verification, docs generation, release support, published docs site. | Contributors and maintainers. |
| Experimental lanes | `platform/`, `src/agent/kernel/`, selected cognition/planning modules | Research and experimental product directions. | Advanced contributors and researchers. |

## 1. CLI Composition

### Primary paths

- `src/cli.ts`
- `src/cli/*Commands.ts`
- `src/cli/errorEnvelope.ts`
- `src/cli/tty.ts`

### Responsibility

The CLI defines the public command surface of ContextOS.
It should:

- register command families
- parse arguments and flags
- normalize JSON and human-readable output
- delegate business logic into reusable modules

### Internal logic

`src/cli.ts` builds the Commander program and registers command groups such as:

- `ctx`
- `goal`, `dec`, `inv`, `comp`, `iter`
- `agent`
- `task`
- `metrics`
- `optimize`
- `local`
- `doctor`
- `ui`

The root CLI also sets process-level defaults such as log routing and cache-policy handling.

### How it connects to the rest of the system

- Calls retrieval and store modules for package-building and validation workflows.
- Calls runtime modules for layout resolution, sessions, caches, and doctor checks.
- Calls agent modules for local-agent profile and run flows.
- Acts as the contract that the VS Code extension prefers to wrap.

### Contributor guidance

If you are adding new behavior, keep command registration in `src/cli/*`, but move the actual logic into domain modules that can also be reused by the SDK or tests.

## 2. Context Engine

### Primary paths

- `src/context-engine/contextStore.ts`
- `src/context-engine/retrieval.ts`
- `src/context-engine/semanticSearch.ts`
- `src/context-engine/evaluation.ts`
- `src/context-engine/retrievalTuning.ts`
- `src/context-engine/contextSuggestion.ts`
- `src/context-engine/contextDoctor.ts`
- `src/context-engine/contextValue.ts`

### Responsibility

This is the core of the `Retrieve` pillar.
It is responsible for:

- loading and validating context units
- building budgeted context packages
- explaining why units were selected or excluded
- evaluating retrieval quality
- tuning profile parameters
- generating context suggestions from repository changes or sessions

### Internal logic

The main retrieval primitive is `buildContextPackage()`.
It combines:

- task tokens and phrase matching
- goals and component anchors
- related-unit proximity
- adaptive weighting strategies
- budget and max-unit enforcement
- cache-assisted corpus precomputation

This area is performance-sensitive and quality-sensitive, which is why it has dedicated eval suites and tuning tools.

### How it connects to the rest of the system

- Powers `cad ctx ...`
- Powers `ContextProvider.buildPackage()`
- Feeds local-agent context preparation
- Supplies diagnostics for optimization and explain-style workflows

### Contributor guidance

Changes here must be validated with both tests and retrieval eval workflows.
A retrieval change that "seems reasonable" is not enough without measurable evidence.

## 3. Runtime State And Services

### Primary paths

- `src/runtime/projectManifest.ts`
- `src/runtime/projectLayout.ts`
- `src/runtime/contextCache.ts`
- `src/runtime/contextIndexCache.ts`
- `src/runtime/storeCache.ts`
- `src/runtime/taskSession.ts`
- `src/runtime/leases.ts`
- `src/runtime/doctor.ts`
- `src/runtime/feedbackStore.ts`
- `src/runtime/cloudConfig.ts`

### Responsibility

This module family owns the local operating system of ContextOS.
It handles:

- project-root resolution
- runtime manifest loading
- cache lifecycle
- task sessions and analytics
- retrieval feedback
- simple coordination via leases
- machine-readiness diagnostics

### Internal logic

Most of this layer is file-backed and uses atomic writes or locks where correctness matters.
This is one of the main reasons ContextOS remains inspectable and robust on a single machine.

### How it connects to the rest of the system

- the CLI depends on it for almost every non-trivial command
- the SDK reuses it directly
- the local stack writes state and logs through it
- tests rely on it for deterministic artifact handling

### Contributor guidance

If you introduce a new kind of runtime artifact, define:

- where it lives
- whether it is authored or runtime-owned
- how it is written atomically
- how readers discover it

## 4. Local-Agent Execution

### Primary paths

- `src/agent/localAgent.ts`
- `src/agent/runStore.ts`
- `src/agent/runSchema.ts`
- `src/agent/llmClient.ts`
- `src/agent/policy.ts`
- `src/agent/efficiency/index.ts`
- `src/agent/safety/`

### Responsibility

This is the core of the `Run` and `Optimize` pillars.
It is responsible for:

- preparing a run workspace
- choosing staged or inplace execution mode
- reading files for the provider
- validating provider responses as patch plans
- applying or rejecting changes under policy
- running validation commands
- writing evidence, traces, and optimization artifacts

### Internal logic

The run store persists discrete artifacts instead of one opaque blob:

- `run.json`
- `evidence.json`
- `patch.diff`
- `trace.json`
- `budget.json`
- `retrieval.json`
- `cache.json`
- `optimization.json`

This structure makes post-run analysis possible from the filesystem alone.

### How it connects to the rest of the system

- invoked by `cad agent local profile` and `cad agent local run`
- wrapped by `AgentRunner` in the SDK
- feeds UI, optimization, telemetry, and recommendation workflows

### Contributor guidance

The local-agent path is high risk because it touches provider behavior, files, validation, and safety.
Changes here should be small, explicit, and artifact-aware.

## 5. SDK Surface

### Primary paths

- `src/cad-sdk/index.ts`
- `src/cad-sdk/contextProvider.ts`
- `src/cad-sdk/agentRunner.ts`
- `src/cad-sdk/pluginRuntime.ts`

### Responsibility

The SDK is the in-process counterpart to the CLI.
It exposes stable programmatic access to:

- context packaging
- task sessions
- cache warming and status
- feedback and review workflows
- local-agent execution
- selected store and utility primitives

### Internal logic

`ContextProvider` is the main class for retrieval-centric workflows.
It wraps project-layout resolution, store loading, retrieval, doctor-like utilities, sessions, and feedback.

`AgentRunner` wraps the local-agent flow for programmatic use.

### How it connects to the rest of the system

- reuses the same domain modules as the CLI
- serves as the stable integration point for Node/TypeScript tools
- exports some experimental cognition and planning helpers alongside stable APIs

### Contributor guidance

Anything exported from `src/cad-sdk/index.ts` should be treated as a compatibility-sensitive surface.

## 6. Domain Stores

### Primary paths

- `src/goal-tracker/`
- `src/decision-recorder/`
- `src/invariant-guardian/`
- `src/component-registry/`
- `src/iteration-memory/`

### Responsibility

These modules parse and manage structured project memory outside the core context-unit store:

- goals
- decisions
- invariants
- components
- iterations

### Why they matter

These stores are not decorative metadata.
They directly improve retrieval quality, planning context, governance checks, and maintainability.

### Contributor guidance

If you add a new memory primitive, it should look and behave like these stores:

- schema-backed
- parseable and testable
- easy to inspect in the repository
- usable from both CLI and SDK

## 7. Internal Packages Workspace

### Primary paths

- `packages/contracts`
- `packages/core-engine`
- `packages/orchestration`
- `packages/plugins`
- `packages/adapters/langchain`
- `packages/adapters/crewai`
- `packages/adapters/autogen`

### Responsibility

These packages hold reusable pieces that are broader than one root CLI command or one app surface.

High-level roles:

- `contracts`: shared schemas and types
- `core-engine`: reusable graph and engine primitives
- `orchestration`: agent-dispatch and coordination helpers
- `plugins`: plugin manifests and plugin-oriented helpers
- adapters: integration edges for external ecosystems

### Contributor guidance

Move code into a workspace package when it is genuinely reusable across boundaries.
If the logic is tightly coupled to the root local workflow, keep it in `src/`.

## 8. Local Stack, Cloud Integration, And Runner

### Primary paths

- `src/local/localStack.ts`
- `src/local/stackState.ts`
- `src/cloud/cloudClient.ts`
- `src/runner/`
- `cloud/apps/web/`
- `cloud/apps/worker/`
- `cloud/openapi/`
- `cloud/supabase/`

### Responsibility

This area extends the local-first spine with optional application surfaces:

- local bootstrap of the cloud control plane
- cloud web UI and APIs
- background worker processing
- runner registration and polling
- cloud project linking

### Internal logic

`src/local/localStack.ts` is the key orchestration entrypoint.
It can:

- ensure web dependencies exist
- generate `.env.local`
- start detached processes
- check health endpoints
- initialize a local runner
- record state under `.cad/local/`

### Contributor guidance

Keep cloud-only logic and local-core logic clearly separated.
The root CLI must remain usable without this lane.

## 9. VS Code Extension

### Primary paths

- `context-ide/vscode/package.json`
- `context-ide/vscode/src/`

### Responsibility

The extension exposes ContextOS workflows inside VS Code.
Its design goal is thinness:

- call stable CLI commands where practical
- surface results in the editor
- avoid reimplementing retrieval or validation logic in the extension host

### Contributor guidance

If you are tempted to duplicate CLI logic in the extension, stop and look for a shared module or a CLI command contract first.

## 10. Documentation, Scripts, And Quality Gates

### Primary paths

- `docs/`
- `scripts/`
- `test/`
- `website/`

### Responsibility

These areas turn repository behavior into maintainable product documentation and enforce quality gates:

- generate reference docs
- verify docs structure and determinism
- run tests and coverage
- package release evidence
- publish the docs site

### Contributor guidance

In this repo, docs are part of the product.
A feature change that alters behavior usually needs:

- tests
- docs
- often an update to generated references or evaluation artifacts

## 11. Experimental And Research Lanes

### Primary paths

- `platform/`
- `agent-cognition-research/`
- `research/`
- selected modules under `src/agent/kernel/`, `src/cognition/`, and `src/planning/`

### Responsibility

These areas let the repository evolve beyond the stable product spine:

- the Python labs runtime explores an alternate execution surface
- the research corpus captures theory, registries, protocols, and reproducibility material
- cognition and planning modules explore richer future workflows

### Contributor guidance

These modules are valuable, but do not treat them as stable contracts unless they are explicitly promoted into the stable CLI/SDK surface.

## Where To Put New Code

Use this shortcut:

- New CLI-only glue: `src/cli/`
- Reusable runtime behavior: `src/runtime/`
- Retrieval or context logic: `src/context-engine/`
- Provider-backed run logic: `src/agent/`
- Public programmatic API: `src/cad-sdk/`
- Reusable cross-surface library: `packages/`
- Optional hosted or web-only feature: `cloud/` or `website/`

If a change does not have an obvious home, it usually means the abstraction is not clear enough yet.
