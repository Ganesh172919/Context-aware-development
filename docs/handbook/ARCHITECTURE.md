---
doc_id: DOC-HANDBOOK-ARCHITECTURE
owner: ContextOS Maintainers
audience:
  - engineer
  - maintainer
status: active
last_verified: 2026-03-22
review_cycle_days: 30
source_of_truth: narrative
depends_on:
  - docs/handbook/OVERVIEW.md
  - docs/ARCHITECTURE.md
  - src/cli.ts
  - src/runtime/projectLayout.ts
  - src/context-engine/retrieval.ts
  - src/agent/runStore.ts
---

# System Architecture

## Executive Summary

ContextOS is organized around a local-first product spine:

1. Structured project knowledge lives in repository files and `.cad/` runtime state.
2. Core retrieval and runtime modules live in `src/`.
3. Stable public interfaces are the `cad` CLI and the TypeScript SDK.
4. Secondary surfaces such as the VS Code extension and cloud control plane build on top of those core behaviors.

The architecture is designed so that the most important workflows remain deterministic, inspectable, and usable on a single developer machine.

## High-Level Topology

```mermaid
flowchart TD
    A["Repository-authored state<br/>Context/, Iterations/, registries"] --> B["Core runtime and retrieval<br/>src/context-engine, src/runtime, src/shared"]
    H[".cad runtime state<br/>project.json, caches, runs, task-sessions"] --> B
    B --> C["Stable interfaces<br/>cad CLI, TypeScript SDK"]
    C --> D["VS Code extension<br/>context-ide/vscode"]
    C --> E["Optional local/cloud lane<br/>cloud/apps/web, cloud/apps/worker"]
    C --> F["Docs and website<br/>docs/, website/"]
    B --> G["Local-agent execution<br/>src/agent"]
    G --> H
```

## Architectural Principles

- Local-first by default. Core product behavior must not require a hosted service.
- File-backed source of truth. Durable state should be visible on disk.
- Deterministic execution. The same inputs should produce explainable outputs.
- Review-first runs. Local-agent execution writes artifacts before the user applies changes.
- Thin integrations. Editor and cloud surfaces should wrap shared logic rather than fork it.
- Clear ownership. Authored state, generated state, and runtime-owned state should remain separate.

## Main Layers

### 1. Repository-authored state

This is the durable knowledge authored and reviewed by humans:

- `Context/`: context units used by retrieval.
- `Iterations/`: iteration records and evolution history.
- `agent-cognition-research/registries/`: goals, decisions, invariants, and components.
- `docs/`: narrative documentation, references, and evaluation assets.

This state travels with the repository and is the long-lived memory of the project.

### 2. Runtime-owned local state

This is the local operational layer under `.cad/`:

- `.cad/project.json`: project manifest and store location mapping.
- `.cad/cache/context/`: retrieval, semsearch, and context-index caches.
- `.cad/runs/<run-id>/`: local-agent run artifacts.
- `.cad/task-sessions/`: task lifecycle records.
- `.cad/analytics/events.jsonl`: productivity telemetry.
- `.cad/leases/`: file-backed coordination primitives.
- `.cad/local/`: cloud-local bootstrap state and logs.

This data is derived or operational. It is important, but it is not the primary authored product memory.

### 3. Core implementation layer

This layer lives in `src/` and contains the product logic:

- `src/context-engine/`: context loading, retrieval, semsearch, evaluation, tuning, suggestions.
- `src/runtime/`: project layout, manifest, cache policy, doctor checks, feedback, sessions, leases.
- `src/shared/`: atomic write helpers, locks, git helpers, YAML utilities, tokenization.
- `src/agent/`: local-agent execution, provider interaction, safety, run store, traces, optimization.
- `src/cad-sdk/`: stable programmatic API over the same core behaviors.

### 4. Public interface layer

- CLI entrypoint: `src/cli.ts`
- SDK exports: `src/cad-sdk/index.ts`

These are the main compatibility boundaries for downstream users.

### 5. Secondary application lanes

- `cloud/apps/web/`: Next.js control plane and API surface.
- `cloud/apps/worker/`: scheduler and background worker.
- `context-ide/vscode/`: thin editor wrapper over CLI and shared workflows.
- `website/`: Docusaurus docs/marketing site.
- `platform/`: experimental Python runtime lane.

## Request And Data Flow

### Generic command flow

For most CLI or SDK requests, the path is:

1. Accept input through CLI flags or SDK method arguments.
2. Resolve the effective project root using `--project-root`, `CAD_PROJECT_ROOT`, `.cad/project.json`, or cwd fallback.
3. Resolve store paths for context, iterations, and registries.
4. Load authored state and runtime caches.
5. Execute the requested workflow: validation, retrieval, metrics, task session, agent run, local stack action, and so on.
6. Persist runtime artifacts or generated output.
7. Return structured output to stdout, JSON files, or the terminal UI.

### Local-agent run flow

The local-agent path is the most important end-to-end execution flow:

```mermaid
sequenceDiagram
    participant Dev as Developer
    participant CLI as cad agent local run
    participant Layout as projectLayout/runtime
    participant Retrieval as context-engine
    participant Agent as localAgent
    participant RunStore as .cad/runs
    participant Validate as validation commands

    Dev->>CLI: requirement + flags
    CLI->>Layout: resolve project root and manifest
    CLI->>Retrieval: build context package
    Retrieval-->>CLI: package + diagnostics + cache metadata
    CLI->>Agent: execute staged or inplace run
    Agent->>RunStore: create run dir and summary
    Agent->>Agent: read files, call provider, apply patch plan
    Agent->>Validate: run validation profile commands
    Validate-->>Agent: pass or fail
    Agent->>RunStore: write evidence, diff, trace, retrieval, cache, optimization
    Agent-->>CLI: summary + run id
    CLI-->>Dev: JSON or terminal output
```

## Storage Model

### Authoritative storage

The default source of truth is the repository plus local runtime files.
The stable product spine does not require a database.

### Runtime artifact boundaries

The system separates long-lived authored content from runtime output:

- author and review `Context/`, `Iterations/`, registries, docs
- inspect but generally do not hand-edit `.cad/cache/` or `.cad/runs/`
- regenerate generated docs or manifests instead of editing generated regions

## Component Responsibilities

### CLI layer

`src/cli.ts` registers command families and root options.
Each command module translates user intent into calls into domain modules.
The CLI should remain thin; business logic should stay in reusable modules.

### Retrieval layer

`src/context-engine/retrieval.ts` is the main selection engine.
It scores context units using:

- task text
- active or explicit goals
- component anchors
- related-unit proximity
- budget and max-unit caps
- optional adaptive and feedback-aware strategies

Its outputs are packages, diagnostics, exclusions, and explanations that downstream workflows can inspect.

### Runtime layer

`src/runtime/` handles operational concerns:

- project discovery
- cache policy and cache warming
- task sessions and analytics
- leases and coordination
- doctor checks and environment readiness
- feedback capture

This layer keeps the rest of the product from having to reinvent filesystem concerns.

### Agent layer

`src/agent/` handles provider-driven execution and run observability:

- workspace resolution and optional git worktrees
- safety checks and policy enforcement
- provider calls through `llmClient`
- validation command execution
- trace, evidence, and optimization persistence

The review-first design is implemented here, not in the CLI layer.

### SDK layer

`src/cad-sdk/contextProvider.ts` and `src/cad-sdk/agentRunner.ts` expose the core workflows without shelling out.
The SDK is intended to mirror stable CLI behavior while remaining easier to embed in Node/TypeScript tools.

## Technologies By Layer

| Layer | Technologies | Why They Matter |
| --- | --- | --- |
| Core runtime | TypeScript, Node.js 20+ | Main implementation language and runtime baseline. |
| CLI | Commander | Structured multi-command CLI composition. |
| Validation/contracts | Zod | Runtime schema validation at file and API boundaries. |
| Structured content | YAML, Markdown, JSON | Human-authorable stores plus machine-readable artifacts. |
| Testing | Vitest | Fast TypeScript-native tests and coverage. |
| Cloud web | Next.js, React, Supabase, Stripe | Hosted control plane and billing-capable app surface. |
| Docs website | Docusaurus | Publishable documentation site from the repo docs corpus. |
| Local cloud bootstrap | Docker, Supabase CLI | Optional local orchestration of the cloud lane. |

## Stability Boundaries

### Stable by intent

- `cad` command families and JSON output envelopes
- SDK exports from `src/cad-sdk/index.ts`
- core runtime behavior around project discovery, retrieval, task sessions, and run artifacts
- run artifact names under `.cad/runs/<run-id>/`

### Active but faster-moving

- cloud app routes and surrounding product workflows
- plugin and adapter ecosystem
- optimization heuristics and recommendation logic

### Experimental

- `src/agent/kernel/`
- advanced autonomous agent paths
- daemon-driven IDE behavior
- selected planning/cognition helpers
- Python labs runtime in `platform/`

## Design Tradeoffs

The architecture makes a few intentional tradeoffs:

- It prefers transparent file-backed state over opaque service state.
- It accepts some filesystem complexity in exchange for inspectability and portability.
- It keeps the CLI as the canonical contract even when richer UX surfaces exist.
- It isolates optional hosted capabilities rather than making them part of the minimum product path.

Those tradeoffs make the repository larger, but they preserve clarity about what the stable product really is.

## Contributor Implications

If you are changing the system, these architectural rules matter:

- Keep business logic in shared modules, not in the CLI registration layer.
- Treat `.cad/` as runtime-owned unless a specific file is documented as user-editable.
- If behavior changes are public, update tests and docs in the same change.
- If a feature is experimental, keep it isolated and label it clearly.
- If a secondary surface can call the CLI or shared module, prefer that over a parallel reimplementation.
