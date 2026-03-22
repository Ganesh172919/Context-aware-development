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

This section simulates a realistic ContextOS workflow from task input to final artifacts so developers can visualize how the system behaves end to end.

## Scenario

A developer wants to add a smoke test for package installation without wasting tokens on unrelated repository context.

## Step 1. Validate the environment

Command:

```powershell
node dist/cli.js doctor --json
```

What happens:

- the doctor checks Node, npm, Git, project files, and optional local-stack prerequisites
- the result is returned as a structured JSON report

Why this matters:

- it prevents starting a workflow on a broken local environment

## Step 2. Validate repository invariants

Command:

```powershell
node dist/cli.js check
```

What happens:

- invariant and repository checks run through the CLI shortcut
- the system confirms that its structured stores and generated expectations are not already in a broken state

## Step 3. Build a context package for the task

Command:

```powershell
node dist/cli.js ctx package --task "Add a smoke test for package install" --budget-tokens 1200 --format summary
```

Conceptual flow:

1. project root and stores are resolved
2. context units and active goals are loaded
3. retrieval scores units against the task text, goals, and components
4. budget and max-unit caps are applied
5. a compact summary of selected context is returned

Expected output shape:

- selected unit summaries
- why they were selected
- budget usage and truncation status where relevant

## Step 4. Profile the run before execution

Command:

```powershell
node dist/cli.js agent local profile --requirement "Add a smoke test for package install" --validation-profile fast --budget-tokens 1200 --json
```

What the profile stage does:

- estimates token and budget impact
- reports projected cost/efficiency characteristics
- helps the user decide whether to proceed

## Step 5. Execute the local-agent run

Command:

```powershell
node dist/cli.js agent local run --requirement "Add a smoke test for package install" --validation-profile fast --budget-tokens 1200 --emit-trace --json
```

Execution behavior:

- the local agent performs a review-first run
- the run is persisted under `.cad/runs/<run-id>/`
- no hidden root mutation is the intended default behavior

Artifacts written:

- `run.json`
- `evidence.json`
- `patch.diff`
- `trace.json`
- `budget.json`
- `retrieval.json`
- `cache.json`
- `optimization.json`

## Step 6. Review the result

Possible follow-up commands:

```powershell
node dist/cli.js optimize report --id <run-id>
node dist/cli.js ui --id <run-id>
```

What the user can inspect:

- selected context and exclusions
- trace and budget data
- cache hit or miss behavior
- optimization recommendations
- staged patch content

## Step 7. Apply or iterate

At this point the user can:

- apply the patch if the result is good
- revise the requirement and rerun
- inspect retrieval quality and tune the profile
- record feedback for future retrieval improvement

## Input-To-Output Summary

Input:

- requirement text
- current repository stores
- runtime config and budgets

Processing:

- project resolution
- store loading
- retrieval scoring and packaging
- local-agent execution
- trace and artifact persistence

Output:

- human-readable CLI output
- machine-readable JSON responses
- `.cad/runs/<run-id>/` artifacts
- optional optimization and UI follow-up views

## Mental Model

ContextOS should feel like:

- a deterministic preparation layer before model execution
- a review-first execution layer during model work
- an observability layer after model work

That combination is what makes it different from a one-shot prompt wrapper.
