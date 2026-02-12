---
doc_id: DOC-REPRODUCIBILITY
owner: ContextOS Maintainers
audience:
  - engineer
  - maintainer
status: active
last_verified: 2026-02-11
review_cycle_days: 30
source_of_truth: narrative
depends_on: []
---

# Reproducibility Report (ContextOS)

This repository is designed for **local-first, deterministic** operation:

- file-backed stores,
- schema validation via `zod`,
- deterministic retrieval and hashed-vector search,
- CI gates based on `cad check` and `vitest`.

## Reproducibility goals

1. A fresh checkout should build and pass tests.
2. The registries and indexes should remain consistent under tooling.
3. The retrieval/search outputs should be deterministic given the same inputs.

## Verified environment (example)

The following values were observed in the repository workspace at the time this document was generated:

- Node.js: `v22.14.0`
- npm: `10.9.2`
- Git commit: `8b287fb4c7fd87dd35e4947ecf57d75f4f4b4b2e`

CI runs Node 20 and 22 across a Win/macOS/Linux matrix (`.github/workflows/ci.yml`).

## Step-by-step reproduction (local)

From the repo root:

```powershell
# Install deps exactly from lockfile
npm ci

# Formatting / lint (should be clean on a fresh checkout)
npm run format:check
npm run lint

# Compile TypeScript into dist/
npm run build

# Validate all stores and verify generated indexes are up-to-date
node dist/cli.js check

# Run tests
npm test

# Optional: show metrics summary
node dist/cli.js metrics

# Optional: deterministic retrieval quality and tuning artifacts
npm run ctx:eval
npm run eval:compare
npm run ctx:eval:profile
npm run ctx:tune
npm run perf:bench
```

Expected outcomes:

- `node dist/cli.js check` exits with code 0 and prints all checks as OK.
- `npm test` exits with code 0.
- `npm run eval:compare` exits with code 0 when no macro metric regresses beyond threshold.

### Restricted environments (Windows `spawn EPERM`)

In some sandboxed or locked-down environments, Node may be prevented from spawning child processes (`child_process.spawn`).
In that case, developer tooling that relies on spawning helper processes (notably `esbuild`) can fail, including:

- `vitest` / Vite (test runner + transforms + config bundling)
- `tsx` (dev runner for TypeScript)

On Windows specifically, Vite may also invoke `net use` during path resolution. If process spawning is blocked, you may see:

- `Error: spawn EPERM`

This is an environment restriction rather than a deterministic failure of ContextOS logic.
Workarounds:

- run tests in a standard local developer environment, or
- run tests in CI (Linux runner), which does not require `net use`.

## Atomic write safety (store corruption prevention)

All store write paths use atomic writes (temp file + rename) to avoid partially-written registries/stores on crashes or
power loss.

Implementation:

- `src/shared/atomicWrite.ts`

Manual validation idea (best-effort):

1. Pick a command that writes to disk (e.g., `cad goal add`, `cad dec add`, `cad comp add`, `cad bundle export`).
2. Run it repeatedly and interrupt the process at random times (Ctrl+C / kill).
3. After each interruption, run `cad check` to confirm registries and indexes are still parseable.

Because writes are atomic, you should observe either:

- the file unchanged (interrupted before rename), or
- a fully-written new version (interrupted after rename),

but not a corrupted “half-written” file.

## Determinism notes

### Context package retrieval (`cad ctx package`)

Deterministic given:

- the same set of context units,
- the same goals registry contents,
- the same command arguments (`--layer`, `--budget`, `--component`, etc).

Selection and scoring are implemented in `src/context-engine/retrieval.ts`.

### Semantic-ish search (`cad ctx semsearch`)

Deterministic given:

- the same input units,
- the same query,
- the same `--dims` value.

Implementation: `src/context-engine/semanticSearch.ts` (feature hashing with deterministic FNV-1a).

### Cross-process store snapshot cache

Read-heavy workflows may use cache artifacts under `.cad/cache/store-snapshot.json`.

Determinism is preserved because cache reuse is gated by file fingerprints:

- relative path
- file size
- `mtimeMs`

When fingerprints change, the cache is rebuilt automatically.

## Known non-determinism / variability

- `cad bundle export` includes `generated_at` timestamps (ISO string).
- `cad metrics` defaults “today” to the current date; override with `--today YYYY-MM-DD` for stable comparisons.
- `cad iter start/end` may capture git state depending on whether `git` is available and the repo has a `.git` directory.

## Reproducibility checklist for PRs

Before opening a PR:

```powershell
npm run format:check
npm run lint
npm run build
node dist/cli.js check
npm test
npm run vscode:build
npm run ctx:eval
npm run eval:compare
npm run perf:bench
```

If you update registries or add new units:

- regenerate indexes (`cad ctx index`, `cad iter index`) or ensure `cad check` remains green.

## Documentation Reproducibility

Docs-as-system controls are deterministic and offline:

```powershell
npm run docs:generate
npm run docs:check
npm run docs:report
```

Determinism guarantee:

- running `npm run docs:generate` repeatedly on identical repo state should produce no diff;
- `check-generated-drift` enforces generated block parity.

Artifacts:

- baseline audit: `docs/ops/docs-baseline-2026-02.json`
- docs health scorecard: `docs/ops/docs-health.md`
- traceability matrix: `docs/traceability/TRACEABILITY_MATRIX.md`

---

## Learning Notes (Added)

### Debugging a “non-deterministic” failure

When a supposedly deterministic workflow produces different output across runs/machines, the usual suspects are:

- **line endings** (CRLF vs LF) in format-sensitive stores,
- **filesystem ordering** (missing explicit sorts),
- **path normalization** (`\\` vs `/`),
- **timestamps** leaking into an output that is expected to be stable,
- **cache corruption** or cache invalidation bugs (local-state under `.cad/`).

Practical triage steps:

1) Run the exact command twice without changing anything.
2) If output differs, capture both outputs and diff them.
3) If the diff is only line endings, normalize using git attributes or editor settings.
4) If the diff is ordering, look for missing sorts in store listing or ranking tie-breaks.

### Reproducibility checklist for changes that touch stores/schemas

- [ ] `node dist/cli.js check` passes on a clean repo state
- [ ] `npm test` passes
- [ ] generated artifacts are updated in the same PR (indexes, generated docs blocks, eval reports if committed)
- [ ] if you changed defaults (retrieval profiles/strategies), include a migration note + evidence
