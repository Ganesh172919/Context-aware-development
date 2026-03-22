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

## High-Level Topology

ContextOS is organized as a local-first product spine with optional surrounding lanes:

```text
structured stores and registries
Context/ + Iterations/ + agent-cognition-research/registries
                |
                v
core runtime and retrieval engine
src/context-engine + src/runtime + src/shared
                |
                v
stable public interfaces
cad CLI + TypeScript SDK
         |                         |
         v                         v
VS Code wrapper              optional Cloud control plane
context-ide/vscode           cloud/apps/web + cloud/apps/worker
```

## Architectural Principles

- local-first by default
- file-backed source of truth for core workflows
- deterministic and inspectable runtime behavior
- CLI is the primary contract
- IDE and cloud layers should wrap or extend stable CLI behavior instead of reimplementing it
- generated or runtime-owned artifacts should be reproducible and clearly separated from authored state

## Main Architectural Layers

### 1. Persistent project state

These directories represent durable developer or system state:

- `Context/`: structured context units
- `Iterations/`: iteration records
- `agent-cognition-research/registries/`: goals, decisions, invariants, components
- `.cad/`: local runtime state such as project manifest, caches, task sessions, leases, and run artifacts

### 2. Core runtime and engines

The core runtime is implemented mainly in `src/`:

- `src/context-engine/`: retrieval, search, packaging, suggestions, evaluation
- `src/runtime/`: project layout, caches, doctor checks, sessions, leases, feedback
- `src/shared/`: atomic writes, locks, git helpers, tokenization, YAML utilities
- `src/agent/`: local-agent execution, traces, policies, run persistence

### 3. Public interfaces

- CLI entrypoint: `src/cli.ts`
- SDK export registry: `src/cad-sdk/index.ts`

These are the most important boundaries for downstream compatibility.

### 4. Secondary product lanes

- `context-ide/vscode/`: editor wrapper
- `cloud/apps/web/`: hosted dashboard and APIs
- `cloud/apps/worker/`: scheduler and runner background processing
- `website/`: documentation and landing page
- `platform/`: experimental Python lane

## Data Flow

The typical data flow for a core workflow looks like this:

1. A user invokes a CLI command or an SDK method.
2. Project layout is resolved through `.cad/project.json`, `CAD_PROJECT_ROOT`, or cwd discovery.
3. Stores are loaded from `Context/`, `Iterations/`, and registries.
4. Retrieval/search logic packages relevant context for the task.
5. The requested action runs:
   - render docs or metrics
   - validate stores
   - create task sessions
   - execute a local agent run
6. Artifacts are written back under `.cad/` or generated output paths.
7. The user inspects results through CLI output, logs, run artifacts, or the terminal UI.

## Runtime State Layout

Core runtime state under `.cad/` includes:

- `.cad/project.json`: workspace/store layout manifest
- `.cad/runs/<run-id>/`: local-agent run artifacts
- `.cad/cache/context/`: retrieval and semsearch caches
- `.cad/task-sessions/`: persistent work sessions
- `.cad/analytics/events.jsonl`: productivity analytics
- `.cad/leases/`: local coordination locks

The key design choice is that the root product does not require a database to operate.
The default source of truth is the repository plus local runtime files.

## Component Interaction

### CLI layer

`src/cli.ts` composes command groups and root options.
Each command module translates CLI input into calls into domain modules.

### Retrieval layer

`src/context-engine/retrieval.ts` is the main selection engine.
It scores context units, applies budgets, and returns structured packages and explanations.

### Runtime layer

`src/runtime/` handles project discovery, cache policy, state files, diagnostics, sessions, and leases.

### Agent layer

`src/agent/` runs local-agent flows, stores run summaries, writes artifacts, and builds trace/optimization outputs.

### SDK layer

`src/cad-sdk/contextProvider.ts` and related files expose the same core logic without requiring shell execution.

## Technologies Used

- TypeScript for the main implementation
- Node.js 20+ as the runtime baseline
- Commander for CLI construction
- Zod for schema validation
- YAML for structured author-facing data files
- Vitest for tests and coverage
- Next.js in the cloud web application
- Supabase for cloud local development and data services
- Docker for cloud-local stack orchestration

## Stable And Experimental Surfaces

Stable root contracts:

- `cad` command groups and machine-readable output contracts
- SDK exports from `src/cad-sdk/index.ts`
- local run artifacts under `.cad/runs/`

Experimental or faster-moving surfaces:

- `src/agent/kernel/`
- advanced autonomous agent path
- daemon-backed IDE behavior
- runner daemon
- workflow scheduling surface
- Python runtime lane under `platform/`

## Architecture Decisions That Matter For Contributors

- if a feature already exists in the CLI, other surfaces should usually call the CLI or shared modules, not reimplement it
- if a file is runtime-owned or generated, regenerate or inspect it instead of hand-editing it
- if a change affects public CLI or SDK behavior, update docs and tests at the same time
- if a feature is experimental, isolate it and label it clearly
