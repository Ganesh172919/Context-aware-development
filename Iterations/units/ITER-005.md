# Iteration record (ContextOS) - machine-parsed YAML.
# Learning notes (added):
# - Why it matters: this is the handoff artifact for a unit of work (objective -> changes -> outcome).
# - Edge case: only one `in_progress` iteration is allowed; close before starting another.
# - Verification: regenerate `Iterations/index.md` via `cad iter index` after adding new records, then run `cad check`.

id: ITER-005
objective: Add git-aware incremental refresh for runtime store snapshots and benchmark dirty transitions
status: completed
goals_served:
  - GOAL-001
decisions_created:
  - DEC-014
components_touched:
  - COMP-014
  - COMP-003
context_updated: []
start_state: {}
changes:
  files:
    - src/runtime/storeCache.ts
    - src/runtime/gitTreeFingerprint.ts
    - src/shared/git.ts
    - src/cli/perfCommands.ts
    - test/storeCache.test.ts
    - docs/CONFIGURATION.md
end_state: {}
outcome:
  success: true
  unexpected_results: []
timestamps:
  started: 2026-02-12
  completed: 2026-02-12
tags:
  - performance
  - cache
  - git
  - benchmark
notes: Adds git-tree fingerprints for clean repos and best-effort changed-path refresh for clean->dirty and head->head transitions; adds a dedicated perf operation for dirty transitions.

