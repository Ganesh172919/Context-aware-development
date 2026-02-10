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
