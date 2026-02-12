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

---

## Learning Notes (Added)

### How to navigate tests (fast)

If youâ€™re debugging a failure, start from the “surface” command and walk inward:

```text
CLI command -> store/schema module -> shared helpers -> fixture -> test assertion
```

Examples:

- `cad check` failures often map to `src/cli/invariantCommands.ts` plus the relevant store(s).
- Context parsing failures map to `src/context-engine/io.ts` and `src/context-engine/contextUnitSchema.ts`.
- Registry parsing failures often map to `src/shared/markdownCodeFence.ts`.

### Adding a new test (practical guidance)

Prefer tests that assert **deterministic outputs**, not fuzzy behavior:

- avoid “time now” dependencies (pass a fixed `--today` date if supported),
- avoid relying on filesystem ordering (sort inputs in the test),
- assert stable tie-break rules for ranking (lexical search, semsearch, packaging).

Minimal workflow for adding a test:

```powershell
# run a single test file (faster feedback loop)
npx vitest run test/contextStore.test.ts
```

### Common failure modes and what they mean

- **Snapshot drift**: a deterministic generator or schema changed; update the expected output (with a rationale) or fix the regression.
- **Index drift**: `Context/index.md` or `Iterations/index.md` was edited by hand; regenerate via `cad ctx index` / `cad iter index`.
- **Registry parse errors**: anchor headings or marker blocks were edited; see `docs/EDGE_CASES.md`.
