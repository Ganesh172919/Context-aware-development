---
doc_id: DOC-BENCHMARKING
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

# Benchmarking (ContextOS)

This repository includes a built-in benchmarking harness:

- `cad perf bench`

This document provides **repeatable, transparent benchmarking procedures** and interpretation guidance.

## What to benchmark

Candidate benchmarks aligned with current functionality:

1. **Context listing and parsing**
   - `cad ctx list --json`
2. **Budgeted retrieval**
   - `cad ctx package --task "..." --layer N --budget B --max-units M`
3. **Hashed semantic search**
   - `cad ctx semsearch "..." --dims D --limit K`
4. **Metrics computation**
   - `cad metrics --json --today YYYY-MM-DD`
5. **Invariant check gate**
   - `cad check --json`

## Built-in harness (`cad perf bench`)

Run a warm-read benchmark for core local read workflows:

```powershell
node dist/cli.js perf bench --iterations 20 --warmup 5 --json --out docs/eval/latest/perf-bench.json
```

Optional SLO assertion:

```powershell
node dist/cli.js perf bench --iterations 20 --warmup 5 --assert-p95 300 --json
```

Optional cache/refresh measurements (recommended for scaling work):

- `--measure-incremental-refresh` adds `store_snapshot_incremental_refresh`
- `--measure-git-dirty-transition` adds `store_snapshot_dirty_transition` (skips if git is unavailable or the repo is not clean at start)

```powershell
node dist/cli.js perf bench --iterations 20 --warmup 5 --measure-incremental-refresh --measure-git-dirty-transition --json --out docs/eval/latest/perf-bench.json
```

Current local policy target for this repo size:

- p95 < 300ms for warm compute-oriented operations (`context_units_iterate`, package/semsearch variants, `metrics`, `check`)
- treat `store_snapshot_load` and `store_snapshot_refresh` as IO-inclusive signals (track trends, not absolute SLOs)

## Scale bench (synthetic stores)

To understand how performance scales with larger context stores, run the synthetic scale bench:

Smoke (1k only):

```powershell
npm run perf:scale:smoke
```

Full (1k, 5k, 10k):

```powershell
npm run perf:scale
```

Optional: also measure clean git-tree → dirty transition refresh inside each synthetic repo:

```powershell
node scripts/ops/scale-bench.mjs --sizes 1000,5000,10000 --iterations 8 --warmup 2 --measure-git-transition --workdir .cad/scale --out docs/eval/latest/scale-bench.json
```

Artifacts:

- `docs/eval/latest/scale-bench.smoke.json` (smoke)
- `docs/eval/latest/scale-bench.json` (full)
- `docs/eval/latest/scale-bench.nightly.json` + `docs/eval/latest/scale-regression-check.nightly.json` (nightly CI)

Regression policy:

- Baseline file: `docs/eval/baselines/scale-bench-baseline.json`
- Checker: `node scripts/ops/check-scale-regression.mjs ...` (fails when p95 latency or p95 RSS exceeds multiplier thresholds)

## PowerShell timing (Windows)

Single run timing:

```powershell
Measure-Command { node dist/cli.js ctx package --task "Add invariant checks" --format summary } | Select-Object TotalMilliseconds
```

Repeated runs:

```powershell
1..20 | ForEach-Object {
  (Measure-Command { node dist/cli.js ctx semsearch "goal alignment" --dims 2048 --limit 10 }).TotalMilliseconds
} | Measure-Object -Average -Minimum -Maximum
```

## Linux/macOS timing (optional)

If you have `hyperfine` installed:

```bash
hyperfine 'node dist/cli.js ctx package --task "Add invariant checks" --format summary'
```

## Methodology recommendations

To keep benchmarks comparable:

- pin the git commit,
- report Node version and OS,
- fix `--today` for metrics,
- avoid mixing runs after changing store contents (or explicitly record changes),
- run at least 10–30 iterations and report min/median/p95.

## Interpreting results

If performance degrades as stores grow, likely causes (current architecture):

- repeated parsing of Markdown/YAML across commands,
- full-directory scans per invocation,
- no persistent index beyond generated markdown tables.

See `docs/ROADMAP.md` for feasible scaling improvements (derived indexes, caching, optional DB).

---

## Learning Notes (Added)

### Benchmark design: what to measure (and what not to)

Try to benchmark “user-visible workflows”, not internal helper functions. Examples:

- `cad check` (full health gate)
- `cad ctx package` (retrieval + formatting)
- `cad ctx semsearch` (vector-ish search)
- `cad ctx eval` (batch evaluation)

Avoid benchmarking commands that depend on external state you canâ€™t pin (network, system-wide caches).

### Warm vs cold runs (why it matters here)

This repo has intentional local-state caches (under `.cad/`) and unavoidable OS-level file caches.
If you care about worst-case latency:

- delete `.cad/cache/` before the run (if your methodology allows),
- or run with flags that disable caches (where supported),
- and report whether runs were “cold” or “warm”.

### Edge cases (Windows specifics)

On Windows, antivirus/indexers and sandbox spawn restrictions can dominate timings.
If you see huge variance, record:

- whether youâ€™re in a restricted environment,
- and whether the command path was `node dist/cli.js ...` or `npx tsx ...`.
