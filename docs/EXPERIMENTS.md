---
doc_id: DOC-EXPERIMENTS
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

# Experiments & Research Workflow (ContextOS)

This repository is structured to support **peer-review-ready, reproducible research** on:

- long-horizon agent reasoning,
- memory-augmented development,
- goal alignment and drift reduction,
- retrieval strategies and context representations.

The conceptual research agenda lives in:

- `agent-cognition-research/research/research_agenda.md`

This document focuses on **how to run and record experiments** using the repository's concrete stores and tooling.

## What counts as an "experiment" here?

In this repo, an experiment is typically one of:

1. A structured change to context representation or retrieval strategy (code change).
2. A controlled comparison of agent performance with/without ContextOS infrastructure (process change).
3. A measurement run using `cad metrics`, `cad ctx package`, and recorded decision/goal alignment outcomes.

There is no ML model training pipeline in this repository, so "training runs" are not first-class artifacts.

## Where experiment artifacts live

### Iteration records (`Iterations/`)

Iteration records are the recommended unit of "work + outcome" logging:

- One YAML record per coherent unit of work.
- Generated index in `Iterations/index.md`.

Use:

- `cad iter start` to begin a record,
- `cad iter end` to complete it,
- link any created decisions and updated context IDs.

This gives you:

- an objective,
- start/end timestamps,
- optional git snapshots,
- lists of touched components and updated context.

### Decision history (`agent-cognition-research/registries/decision_history.md`)

Use decisions to capture:

- why a retrieval strategy changed,
- why a new invariant was introduced,
- why a registry schema evolved.

### Metrics (`cad metrics`)

Use metrics snapshots to support empirical work:

- overdue reviews,
- active goals missing context,
- distributions of types/statuses.

For stable comparisons, set:

- `cad metrics --today YYYY-MM-DD --json`

## Suggested experiment logging procedure

1. Define the hypothesis and evaluation criteria in a decision record (if significant).
2. Start an iteration:
   ```powershell
   node dist/cli.js iter start --objective "Compare semsearch dims=512 vs dims=2048 for retrieval quality" --tag experiment
   ```
3. Run the experiment steps and capture outputs (scripts, logs, or manual notes).
4. Update context units if new decision-shaping knowledge emerges.
5. End the iteration and link created decisions/context IDs:
   ```powershell
   node dist/cli.js iter end ITER-001 --success true --decision DEC-012 --context CTX-018 --notes "dims=2048 reduced miss rate in this task set"
   ```
6. Keep the stores consistent:
   ```powershell
   node dist/cli.js check
   npm test
   ```

## Reproducibility expectations (research-grade)

For experiments intended for publication:

- record the git commit hash,
- record Node/npm versions,
- record the exact CLI commands and parameters used,
- store "before/after" metrics as JSON snapshots,
- capture negative results and failure modes.

## Future directions (aligned with repo contents)

The current repo provides deterministic, dependency-free retrieval and "semantic-ish" search.
Research extensions that fit this foundation include:

- retrieval ablation studies (layer 1 vs 2 vs 3 vs 4),
- budget sensitivity studies (`--budget` vs decision quality),
- semantic search stability tests (tokenization, dims, includeDeprecated behavior),
- protocol compliance measurement (pre-action checks and post-action updates).

See `docs/ROADMAP.md` for engineering and research roadmap items.

---

## Learning Notes (Added)

### Minimal experiment log template (copy/paste)

Use this when recording an experiment under `docs/experiment-logs/`:

```text
Experiment:
  hypothesis:
  change:
  command(s):
  artifacts_written:
  metrics_before:
  metrics_after:
  unexpected_results:
  conclusion:
  followups:
Environment:
  git_commit:
  node_version:
  os:
```

### Practical tip: keep "inputs" and "outputs" separate

To preserve reproducibility, try to keep:

- **inputs** (suite YAML, profile YAML, fixed budgets/top-k) committed and stable, and
- **outputs** (latest reports) generated into `docs/eval/latest/` or separate artifact folders.

Then use regression scripts to compare outputs against committed baselines.

### Tie experiments back to governance

If an experiment reveals a repeated failure mode, consider:

- adding a new invariant or doctor heuristic,
- adding an eval case to the relevant suite,
- and updating traceability mappings so the concept -> operation -> metric chain stays explicit.
