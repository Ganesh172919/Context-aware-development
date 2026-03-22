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

This section breaks the repository into practical modules so contributors can understand where code belongs and what each area is responsible for.

## 1. CLI Composition

Primary files:

- `src/cli.ts`
- `src/cli/*Commands.ts`

Responsibility:

- define the public command surface
- parse flags and arguments
- delegate real work into domain modules
- normalize CLI output and error envelopes

Internal logic:

- Commander builds the root program
- command families are registered from per-domain modules
- global options such as project-root override and cache policy are applied before command execution

Connection to the rest of the system:

- calls runtime, store, retrieval, agent, and cloud modules
- is the main contract consumed by the VS Code wrapper

## 2. Context Engine

Primary files:

- `src/context-engine/contextStore.ts`
- `src/context-engine/retrieval.ts`
- `src/context-engine/semanticSearch.ts`
- `src/context-engine/evaluation.ts`
- `src/context-engine/retrievalTuning.ts`
- `src/context-engine/contextSuggestion.ts`

Responsibility:

- load and validate context units
- package budgeted context for tasks
- perform lexical and semantic-style matching
- evaluate and tune retrieval behavior
- suggest new context based on diffs or sessions

Internal logic:

- retrieval scores units using goals, components, task tokens, relationships, and strategy-specific weighting
- semantic search uses local embedding-style or hashed-vector support
- tuning and eval suites compare retrieval behavior against fixture-based expectations

Connections:

- used by `cad ctx ...`
- used by the SDK `ContextProvider`
- feeds local-agent runs and optimization workflows

## 3. Runtime State And Services

Primary files:

- `src/runtime/projectManifest.ts`
- `src/runtime/projectLayout.ts`
- `src/runtime/contextCache.ts`
- `src/runtime/contextIndexCache.ts`
- `src/runtime/taskSession.ts`
- `src/runtime/leases.ts`
- `src/runtime/doctor.ts`
- `src/runtime/feedbackStore.ts`

Responsibility:

- discover the effective workspace
- manage caches and runtime-owned files under `.cad/`
- persist task sessions and productivity events
- persist retrieval feedback
- perform prerequisite and setup diagnosis
- provide small coordination primitives such as leases

Internal logic:

- file-backed state with atomic writes and locks
- project-root resolution independent of current directory
- cache mutation controlled by explicit policy

Connections:

- shared by CLI, SDK, local stack, and tests

## 4. Agent Execution

Primary files:

- `src/agent/localAgent.ts`
- `src/agent/runStore.ts`
- `src/agent/runSchema.ts`
- `src/agent/efficiency/index.ts`
- `src/agent/llmClient.ts`

Responsibility:

- run local-agent workflows
- stage patches and evidence before apply
- persist traces, summaries, and optimization outputs
- expose provider/model and budget-related execution behavior

Internal logic:

- run ids and artifact directories are generated under `.cad/runs/<id>/`
- execution artifacts are written as discrete files rather than opaque blobs
- stale runs and cancellation are tracked at the file-backed run-store level

Connections:

- called by `cad agent ...`
- used indirectly by SDK `AgentRunner`
- optimization and UI commands read run artifacts later

## 5. SDK Surface

Primary files:

- `src/cad-sdk/index.ts`
- `src/cad-sdk/contextProvider.ts`
- `src/cad-sdk/agentRunner.ts`
- `src/cad-sdk/pluginRuntime.ts`

Responsibility:

- expose a programmatic API for retrieval, sessions, suggestions, caches, and local-agent workflows
- mirror stable CLI behavior without shelling out

Internal logic:

- `ContextProvider` loads stores, builds packages, warms caches, records feedback, and manages task sessions
- `AgentRunner` wraps the local-agent entrypoints

Connections:

- intended for other TypeScript applications, services, or tools
- should remain semver-conscious because it is part of the exported package surface

## 6. Domain Stores

Primary files:

- `src/goal-tracker/`
- `src/decision-recorder/`
- `src/invariant-guardian/`
- `src/component-registry/`
- `src/iteration-memory/`

Responsibility:

- parse and validate structured project memory beyond context units
- provide stable access patterns for goals, decisions, invariants, components, and iterations

Connections:

- retrieval uses goals and components as anchors
- checks and maintenance workflows validate registries
- task planning and governance features depend on these stores

## 7. Local Stack And Cloud Integration

Primary files:

- `src/local/localStack.ts`
- `src/local/stackState.ts`
- `src/cloud/cloudClient.ts`
- `src/runner/*`
- `cloud/apps/web/`
- `cloud/apps/worker/`

Responsibility:

- boot a local cloud-style stack
- wire the web app, worker, runner, and Supabase state together
- manage local process orchestration and health checks

Internal logic:

- detached process management for web, worker, and runner
- local state persisted under `.cad/local`
- environment generation for the cloud web app

Connections:

- optional for core local CLI use
- required for broader local cloud-control-plane workflows

## 8. Shared Utilities

Primary files:

- `src/shared/atomicWrite.ts`
- `src/shared/fileLock.ts`
- `src/shared/tokenization.ts`
- `src/shared/yamlFile.ts`
- `src/shared/gitWorktree.ts`

Responsibility:

- provide safe low-level helpers used across multiple modules

Why this matters:

- a large amount of ContextOS correctness depends on predictable filesystem writes, locking, parsing, and tokenization

## 9. Packages Workspace

Primary package groups:

- `packages/contracts`
- `packages/core-engine`
- `packages/orchestration`
- `packages/plugins`
- `packages/adapters/*`

Responsibility:

- hold reusable library-style logic that is bundled into or used by the root release

Contributor rule:

- when functionality is broadly reusable and not tied to one CLI command, a package may be the right home
- when functionality is specific to the root local workflow, keep it in `src/` unless there is a clear reuse case

## 10. Documentation, Scripts, And Quality Gates

Primary areas:

- `docs/`
- `scripts/`
- `test/`

Responsibility:

- generate reference docs
- verify link integrity, frontmatter, traceability, and determinism
- run unit, integration, CLI, and docs tests

Contributor rule:

- code changes that alter behavior should usually also alter tests and at least one relevant doc
