---
doc_id: DOC-HANDBOOK-WORKFLOW-SIMULATION
owner: ContextOS Maintainers
audience:
  - engineer
  - contributor
status: active
last_verified: 2026-03-22
review_cycle_days: 30
source_of_truth: narrative
depends_on:
  - docs/handbook/INSTALLATION.md
  - docs/handbook/CLI_SDK_REFERENCE.md
  - src/context-engine/retrieval.ts
  - src/agent/runStore.ts
---

# Workflow Simulation

This section simulates a realistic ContextOS workflow from developer request to final artifacts.
The goal is not just to show commands, but to make the internal execution model easy to picture.

## Scenario

A developer wants to add a package-install smoke test.
They want:

- focused context instead of the whole repository
- a review-first run rather than silent edits
- validation before trusting the output
- artifacts they can inspect after the run

## End-To-End Flow

```mermaid
flowchart TD
    A["Developer requirement"] --> B["doctor + check"]
    B --> C["Resolve project root and stores"]
    C --> D["Build context package"]
    D --> E["Profile run"]
    E --> F["Execute local-agent run"]
    F --> G["Validate patch"]
    G --> H["Write run artifacts"]
    H --> I["Inspect optimize/ui output"]
    I --> J["Apply patch or iterate"]
```

## Step 1. Validate The Environment

Command:

```powershell
node dist/cli.js doctor --json
```

What happens internally:

1. The command checks Node, npm, and Git.
2. It verifies expected repository files such as `package.json`, `.cad/project.json`, and `.cad/secrets.example.json`.
3. It can also report optional prerequisite status such as Python, Docker, or Supabase readiness.

Why this matters:

- It catches machine-level failures before you debug the wrong problem.
- It gives a machine-readable readiness report for automation.

## Step 2. Validate Repository Invariants

Command:

```powershell
node dist/cli.js check
```

What happens internally:

1. The CLI routes the command to the invariant-check path.
2. Structured stores and registries are parsed.
3. Known invariants and consistency expectations are verified.

Why this matters:

- It prevents an agent run from operating on already-invalid project memory.
- It separates repository health issues from agent quality issues.

## Step 3. Build A Context Package

Command:

```powershell
node dist/cli.js ctx package --task "Add a smoke test for package install" --budget-tokens 1200 --format summary
```

What happens internally:

1. `resolveProjectLayout()` determines the effective project root and store paths.
2. Context units are loaded from `Context/`.
3. Goals and components are loaded from the registries.
4. Retrieval scores units using task tokens, goals, components, related links, and the selected strategy.
5. Budget and max-unit caps are enforced.
6. A summarized package is returned.

What the output represents:

- the chosen units
- why they were chosen
- whether the package was truncated
- how much budget was used
- optional cache information and explanations when diagnostics are enabled

## Step 4. Profile The Run Before Spending More Time

Command:

```powershell
node dist/cli.js agent local profile --requirement "Add a smoke test for package install" --validation-profile fast --budget-tokens 1200 --json
```

What happens internally:

1. The profile command builds the same kind of context package the run would use.
2. It computes trace-like budget and optimization metadata.
3. It reports expected provider, model preference, cache reuse, and validation profile effects.

Why this matters:

- It lets a developer decide whether the run is scoped correctly before starting the full agent flow.
- It surfaces token and validation assumptions early.

## Step 5. Execute The Review-First Local-Agent Run

Command:

```powershell
node dist/cli.js agent local run --requirement "Add a smoke test for package install" --validation-profile fast --budget-tokens 1200 --emit-trace --json
```

What happens internally:

1. A run id is created.
2. The run directory `.cad/runs/<run-id>/` is created immediately.
3. The agent resolves its workspace:
   - staged git worktree when available and requested
   - or the repo root for inplace mode
4. The context package summary is prepared for the provider prompt.
5. The provider can request file reads or propose a patch plan.
6. The patch plan is validated against policy rules.
7. The patch is applied inside the run workspace.
8. The safety pipeline checks the generated content.
9. Validation commands run according to the selected profile.
10. Summary, evidence, trace, budget, retrieval, cache, and optimization artifacts are written.

Important design property:

- The default local-agent flow is review-first.
- The presence of `patch.diff` does not mean the root working tree was silently mutated.

## Step 6. Inspect The Persisted Artifacts

Typical follow-up commands:

```powershell
node dist/cli.js optimize report --id <run-id>
node dist/cli.js ui --id <run-id>
```

Artifacts written by the run store:

- `run.json`: top-level run summary and status
- `evidence.json`: execution evidence, workspace details, commands, and timeline
- `patch.diff`: staged diff produced by the run
- `trace.json`: detailed trace including retrieval and optimization inputs
- `budget.json`: budget summary
- `retrieval.json`: retrieval details for the run
- `cache.json`: cache usage metadata
- `optimization.json`: recommendation and waste analysis

Example artifact tree:

```text
.cad/
  runs/
    <run-id>/
      run.json
      events.jsonl
      evidence.json
      patch.diff
      trace.json
      budget.json
      retrieval.json
      cache.json
      optimization.json
```

## Step 7. Decide What To Do Next

At this stage the developer has options:

- accept the patch and apply it
- reject the result and refine the requirement
- inspect retrieval diagnostics to improve context selection
- record retrieval feedback for future tuning
- compare optimization output across runs

That is the key difference from a one-shot prompt workflow: the result is a traceable state transition, not just generated text.

## Input, Processing, Output

### Inputs

- requirement text
- project manifest and store locations
- authored context units and registries
- runtime config and cache state
- validation profile and optional provider settings

### Processing

- project-root resolution
- authored-state loading
- retrieval scoring and budget enforcement
- provider-driven patch planning
- safety checks
- validation commands
- artifact persistence and optimization analysis

### Outputs

- terminal output
- optional JSON payloads
- persisted run artifacts under `.cad/runs/<run-id>/`
- optional follow-up views through `optimize` or `ui`

## Equivalent SDK Flow

The same core workflow can be approximated in-process:

```ts
import { ContextProvider, AgentRunner } from 'context-aware-development';

const provider = new ContextProvider({ projectRoot: process.cwd() });
const pkg = await provider.buildPackage({
  task: 'Add a smoke test for package install',
  budgetTokens: 1200,
  diagnostics: true,
  explain: true
});

const runner = new AgentRunner({ projectRoot: process.cwd() });
const result = await runner.run('Add a smoke test for package install');

console.log(pkg.units.length, result.runId, result.summary.status);
```

The difference is only the interface.
The underlying behavior still depends on the same retrieval, runtime, and run-store modules.

## Mental Model

The most useful way to think about ContextOS is:

- retrieval is the preparation layer
- local-agent execution is the controlled mutation layer
- run artifacts are the observability layer
- optimization output is the learning layer

Every major feature in the repository fits somewhere in that loop.
