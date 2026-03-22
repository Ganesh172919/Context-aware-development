---
doc_id: DOC-LOCAL-AGENT-WALKTHROUGH
owner: ContextOS Maintainers
audience:
  - engineer
  - maintainer
status: active
last_verified: 2026-03-21
review_cycle_days: 30
source_of_truth: tested
depends_on:
  - docs/GETTING_STARTED.md
  - docs/TRACE_SCHEMA.md
---

# Local Agent Walkthrough

This is the canonical localhost-first use case.

## Scenario

A solo developer wants to change a repository with an AI agent, but wants to understand cost before running, inspect waste after running, compare results against imported sessions from other tools, and keep the patch review-first.

## Steps

1. Validate the local environment before the first run.

```powershell
cad doctor
```

2. Seed or import comparison data when you want a baseline from another agent tool.

```powershell
cad demo seed --json
cad ingest --file ./fixtures/cursor-session.json --source cursor --json
```

3. Retrieve the smallest useful context package.

```powershell
cad ctx package --task "Add a smoke test for package install" --budget-tokens 1200 --format summary
```

4. Profile the run before spending tokens.

```powershell
cad agent local profile --requirement "Add a smoke test for package install" --validation-profile fast --budget-tokens 1200 --json
```

5. Run the local agent with trace emission enabled.

```powershell
cad agent local run --requirement "Add a smoke test for package install" --validation-profile fast --budget-tokens 1200 --emit-trace --json
```

6. Inspect lifecycle state, compare with another session, and review the patch.

```powershell
cad agent local status --id <run-id>
cad optimize report --id <run-id>
cad optimize compare --before demo_codex_prefix --after <run-id>
cad agent local diff --id <run-id>
cad agent local apply --id <run-id>
```

7. Open the terminal dashboard and then check the local value scoreboard.

```powershell
cad ui --id <run-id>
```

```powershell
cad metrics --agent-cost --json
```

## Expected outputs

- a staged patch under `.cad/runs/<run-id>/patch.diff`
- trace artifacts under `.cad/runs/<run-id>/trace.json` and `optimization.json`
- lifecycle metadata in `.cad/runs/<run-id>/run.json`, including validation profile, timeout, and stale/cancel state when relevant
- a synced native session record under `.cad/telemetry/sessions/<run-id>.json`
- imported external telemetry under `.cad/telemetry/sessions/*.json`
- a task session under `.cad/task-sessions/`
- additive analytics visible through `cad metrics --agent-cost`
