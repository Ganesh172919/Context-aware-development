---
doc_id: DOC-TRACE-SCHEMA
owner: ContextOS Maintainers
audience:
  - engineer
  - maintainer
status: active
last_verified: 2026-03-21
review_cycle_days: 30
source_of_truth: implementation
depends_on:
  - src/agent/runSchema.ts
  - src/agent/runStore.ts
  - src/agent/efficiency/index.ts
---

# Local Run Trace Schema

Local agent runs write artifacts under `.cad/runs/<run-id>/`.

## Files

- `run.json`: compact summary for `cad agent local list|get` and metrics aggregation
- `evidence.json`: ordered evidence steps and command outcomes
- `patch.diff`: reviewable patch payload
- `trace.json`: full token/cost trace
- `budget.json`: extracted budget payload from the trace
- `retrieval.json`: selected units, exclusions, truncation, and cache snapshot
- `cache.json`: retrieval cache effectiveness payload
- `optimization.json`: waste drivers and optimization recommendations

## `trace.json`

Top-level fields:

- `schema_version`
- `generated_at`
- `run_id`
- `mode`: `profile|run`
- `requirement`
- `llm`: provider/model
- `budget`: token/USD/context limits plus char-budget compatibility data
- `retrieval`: selected units, skipped units, exclusion reasons, token/char budget usage, cache effectiveness
- `prompt`: included/compressed/pruned segment counts and token usage
- `cost`: estimated and actual cost plus budget status
- `optimization`: recommended profile, savings opportunity, waste drivers, recommendations

## `run.json`

`run.json` keeps the core listing surface stable while adding optimization metadata:

- `retrieval`
- `token_budget`
- `token_usage`
- `cost_estimate`
- `cost_actual`
- `cache_effectiveness`
- `waste_drivers`
- `optimization`

Use `run.json` for dashboards and `trace.json` for deeper analysis.
