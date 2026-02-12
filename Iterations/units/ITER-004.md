# Iteration record (ContextOS) - machine-parsed YAML.
# Learning notes (added):
# - Why it matters: this is the handoff artifact for a unit of work (objective -> changes -> outcome).
# - Edge case: only one `in_progress` iteration is allowed; close before starting another.
# - Verification: regenerate `Iterations/index.md` via `cad iter index` after adding new records, then run `cad check`.

id: ITER-004
objective: Make evidence refresh produce complete artifacts (frontmatter + goal-doctor + dashboard)
status: completed
goals_served:
  - GOAL-001
decisions_created: []
components_touched:
  - COMP-003
context_updated: []
start_state: {}
changes:
  files:
    - scripts/refresh-evidence.mjs
    - scripts/ops/baseline-dashboard.mjs
    - docs/ops/maintainer-evidence-checklist.md
    - docs/CI_CD.md
    - test/baselineDashboardScript.test.ts
    - test/refreshEvidenceQuick.test.ts
end_state: {}
outcome:
  success: true
  unexpected_results: []
timestamps:
  started: 2026-02-12
  completed: 2026-02-12
tags:
  - evidence
  - ops
  - artifacts
notes: Ensures evidence refresh generates docs-frontmatter + goal-doctor artifacts and that the baseline dashboard is artifact-complete (no silent -1 fallbacks).

