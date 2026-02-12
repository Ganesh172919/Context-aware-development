---
doc_id: DOC-EXPERIMENT-LOGS-INDEX
owner: ContextOS Maintainers
audience:
  - researcher
  - engineer
status: active
last_verified: 2026-02-10
review_cycle_days: 30
source_of_truth: narrative
depends_on:
  - docs/EXPERIMENTS.md
  - docs/REPRODUCIBILITY.md
---
# Experiment Logs

This folder contains time-stamped, append-only experiment and baseline logs.

Use these logs for:

- reproducibility (what was run and with which versions),
- peer review (verifiable outputs),
- regression tracking (before and after snapshots).

## Current Index

- `docs/experiment-logs/2026-02-07_baseline.md`

## Recommended Contents per Log

- date and git commit hash,
- Node/npm versions,
- commands executed,
- key outputs (metrics JSON, `cad check`, benchmark snippets),
- interpretation (what changed and why it matters).

---

## Learning Notes (Added)

### A minimal experiment log template (copy/paste)

```text
Date:
Git commit:
Environment:
  OS:
  Node:
  npm:
Goal:
  What question are we answering?
Commands:
  - ...
Artifacts produced:
  - ...
Results summary:
  - ...
Interpretation:
  - ...
Next steps:
  - ...
```

### Practical linking hygiene

If a log corresponds to real work (not just exploratory runs), link it to:

- the iteration record (`Iterations/units/ITER-###.md`),
- and any decisions made (`decision_history.md`),

so the repositoryâ€™s “memory graph” remains navigable.
