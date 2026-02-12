# Iteration record (ContextOS) - machine-parsed YAML.
# Learning notes (added):
# - Why it matters: this is the handoff artifact for a unit of work (objective -> changes -> outcome).
# - Edge case: only one `in_progress` iteration is allowed; close before starting another.
# - Verification: regenerate `Iterations/index.md` via `cad iter index` after adding new records, then run `cad check`.

id: ITER-003
objective: Add deterministic adoption fixtures and threshold gate for release readiness
status: completed
goals_served:
  - GOAL-001
decisions_created:
  - DEC-011
  - DEC-013
components_touched:
  - COMP-003
  - COMP-008
  - COMP-010
context_updated:
  - CTX-011
  - CTX-014
start_state: {}
changes:
  files:
    - scripts/ops/check-adoption-signals.mjs
    - docs/eval/fixtures/feedback/events.sample.jsonl
    - docs/eval/fixtures/task-sessions/TSK-AAAABBBB.json
    - docs/eval/fixtures/analytics/events.sample.jsonl
end_state: {}
outcome:
  success: true
  unexpected_results: []
timestamps:
  started: 2026-02-11
  completed: 2026-02-11
tags:
  - adoption
  - fixtures
  - release
notes: Added committed adoption evidence and non-regression gate for v0.5 hardening.
