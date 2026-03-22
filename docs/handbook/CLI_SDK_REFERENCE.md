---
doc_id: DOC-HANDBOOK-CLI-SDK
owner: ContextOS Maintainers
audience:
  - engineer
  - integrator
  - contributor
status: active
last_verified: 2026-03-22
review_cycle_days: 30
source_of_truth: narrative
depends_on:
  - docs/handbook/MODULES.md
  - docs/CLI_REFERENCE.md
  - docs/API_REFERENCE.md
  - src/cad-sdk/index.ts
---

# CLI And SDK Reference Guide

This file is the practical usage layer of the handbook.
Use it when you already understand the architecture and need to know which entrypoint to call, what it returns, and how to integrate it safely.

## CLI Entry Points

### From a built repository

```powershell
node dist/cli.js --help
```

### From a global install

```powershell
cad --help
```

### From source during development

```powershell
npx tsx src/cli.ts --help
```

## High-Value CLI Families

| Command family | Main purpose |
| --- | --- |
| `cad ctx` | Context validation, indexing, search, package building, eval, tuning, review, suggestions. |
| `cad goal`, `cad dec`, `cad inv`, `cad comp`, `cad iter` | Structured memory and registry workflows. |
| `cad agent` | Local-agent profile, run, apply, artifact inspection, and evaluation. |
| `cad task` | Task session lifecycle. |
| `cad optimize` | Post-run optimization and recommendation analysis. |
| `cad metrics` | Analytics and summary reporting. |
| `cad doctor` | Environment and prerequisite checks. |
| `cad local` | Local cloud-style stack orchestration. |
| `cad ui` | Terminal UI for runs and related outputs. |

For exhaustive generated help, use `docs/CLI_REFERENCE.md`.

## Common CLI Recipes

### Validate baseline repository health

```powershell
node dist/cli.js doctor --json
node dist/cli.js check
```

### Build a context package

```powershell
node dist/cli.js ctx package --task "Understand retrieval behavior for local runs" --budget-tokens 1200 --format summary
```

Use this when you want a deterministic explanation of which context units are relevant before you spend model tokens on a run.

### Run retrieval evaluation or tuning

```powershell
node dist/cli.js ctx eval --suite docs/eval/suites/retrieval-core.yml --mode both --top-k 10 --json
node dist/cli.js ctx tune --suite docs/eval/suites/retrieval-core.yml --mode both --top-k 10 --profile-file docs/eval/profiles/retrieval-profiles.yml --out docs/eval/latest/retrieval-tune.json
```

### Profile a local-agent run before executing it

```powershell
node dist/cli.js agent local profile --requirement "Add a smoke test for package install" --validation-profile fast --budget-tokens 1200 --json
```

This is the low-risk way to inspect expected budget, retrieval, and optimization characteristics.

### Execute a review-first local-agent run

```powershell
node dist/cli.js agent local run --requirement "Add a smoke test for package install" --validation-profile fast --emit-trace --json
```

The important output is the run id.
Use that run id to inspect artifacts and optimization data later.

### Inspect run artifacts and optimization output

```powershell
node dist/cli.js optimize report --id <run-id>
node dist/cli.js optimize queue list
node dist/cli.js ui --id <run-id>
```

### Start and finish a task session

```powershell
node dist/cli.js task start --task "Investigate retrieval drift" --json
node dist/cli.js task checkpoint <session-id> --from-diff --json
node dist/cli.js task close <session-id> --success true --json
```

### Start the optional local stack

```powershell
node dist/cli.js local up --lite --demo --json
node dist/cli.js local status --json
```

## CLI Output Conventions

The CLI is designed for both humans and automation:

- stdout should contain the command result
- stderr should contain logs or diagnostics
- many commands support `--json`

For automation, always prefer `--json` when it exists.

## SDK Entry Point

The stable package entrypoint is:

```ts
import { ContextProvider, AgentRunner } from 'context-aware-development';
```

The SDK is exported from `src/cad-sdk/index.ts`.
That file is the compatibility-sensitive public API surface.

## Most Important SDK Classes And Functions

### `ContextProvider`

Use `ContextProvider` when you need retrieval-centric workflows:

- build packages
- explain selections
- warm or inspect caches
- manage task sessions
- record retrieval feedback
- run context or goal doctor checks

Example:

```ts
import { ContextProvider } from 'context-aware-development';

const provider = new ContextProvider({ projectRoot: process.cwd() });

const pkg = await provider.buildPackage({
  task: 'Trace token hotspots in local agent runs',
  budgetTokens: 1200,
  diagnostics: true,
  explain: true
});

console.log(pkg.strategy, pkg.units.map((entry) => entry.unit.id));
```

### `AgentRunner`

Use `AgentRunner` when you need the local-agent execution flow in-process.

Example:

```ts
import { AgentRunner } from 'context-aware-development';

const runner = new AgentRunner({ projectRoot: process.cwd() });
const result = await runner.run('Add a package-install smoke test');

console.log(result.runId, result.summary.status);
```

### `PluginRuntime`

Use this when you are extending plugin-oriented execution paths.
Treat it as narrower and more integration-specific than the general retrieval or local-agent APIs.

### Store and utility exports

The SDK also exports lower-level utilities such as:

- `ContextStore`
- `GoalStore`
- `DecisionHistoryStore`
- `InvariantStore`
- `ComponentStore`
- `IterationStore`
- `buildContextPackage()`
- `evaluateRetrievalSuite()`
- `tuneRetrievalProfile()`

These are useful when you want direct control over one layer rather than a high-level workflow wrapper.

## SDK Workflow Examples

### Build a package and create a task session

```ts
import { ContextProvider } from 'context-aware-development';

const provider = new ContextProvider({ projectRoot: process.cwd() });

const started = await provider.startTaskSession({
  task: 'Improve retrieval recall for debugging tasks',
  diagnostics: true,
  explain: true
});

console.log(started.session.id, started.contextPackage.units.length);
```

### Close a task session after work completes

```ts
await provider.closeTaskSession({
  id: started.session.id,
  success: true,
  notes: 'Validated the retrieval change and recorded feedback.'
});
```

### Warm caches ahead of repeated package requests

```ts
const warmed = await provider.warmContextCaches({
  index: true,
  embeddings: true,
  dims: 512
});

console.log(warmed.key, warmed.retrieval.units_count);
```

## Integration Patterns

### Pattern 1: Shell out to the CLI

Use this when:

- your host app is not TypeScript
- you want strict parity with the user-facing contract
- you prefer process isolation over in-memory composition

Tradeoff:

- easier cross-language integration
- less ergonomic than direct in-process APIs

### Pattern 2: Use the SDK directly

Use this when:

- your host app is Node/TypeScript
- you want structured objects instead of parsing CLI output
- you need to compose retrieval or run workflows with your own logic

Tradeoff:

- more direct control
- stronger coupling to the SDK export surface

### Pattern 3: Thin wrapper over stable contracts

This is the intended pattern for IDE integrations:

- keep the CLI or shared module as the source of truth
- present richer UX in the host surface
- avoid copying retrieval, validation, or artifact logic into the wrapper

## Run Artifact Contract

For local-agent runs, the important persisted contract is the run directory:

- `.cad/runs/<run-id>/run.json`
- `.cad/runs/<run-id>/evidence.json`
- `.cad/runs/<run-id>/patch.diff`
- `.cad/runs/<run-id>/trace.json`
- `.cad/runs/<run-id>/budget.json`
- `.cad/runs/<run-id>/retrieval.json`
- `.cad/runs/<run-id>/cache.json`
- `.cad/runs/<run-id>/optimization.json`

If you build tooling around local runs, prefer these files over scraping terminal output.

## Stability Notes

### Stable by intent

- root CLI command families
- `ContextProvider`
- `AgentRunner`
- core store exports
- retrieval, session, feedback, and run artifact contracts used by the main product path

### Active but faster-moving

- plugin runtime behavior
- optimization heuristics
- adapters and integration helpers

### Experimental

- `CadAgent`
- selected cognition graph and planning helpers
- daemon and runner-related APIs that are not part of the stable root lane

If you depend on experimental exports, hide them behind your own compatibility layer.
