# Test Suite (Vitest)

This folder contains the automated test suite for the ContextOS MVP implementation.

## What is covered

The tests focus on:

- store parsing and validation behavior (Context Store + registries),
- invariant checks and edge cases (duplicate IDs, invalid formats),
- deterministic retrieval and semantic-ish search behavior,
- metrics correctness (counts, overdue review calculations),
- bundle import/export behavior (conflict detection).

## How to run

From repo root:

```powershell
npm test
```

If you want the full “CI-equivalent” local check:

```powershell
npm run build
node dist/cli.js check
npm test
```

## Notes on restricted environments

Some sandboxes block Node subprocess spawning (`child_process.spawn`), which can prevent `vitest` (and other tooling like `tsx`) from running.

In those environments, you can still validate core invariants via:

```powershell
npm run build
node dist/cli.js check
```

CI (`.github/workflows/ci.yml`) is the recommended baseline for test execution.
