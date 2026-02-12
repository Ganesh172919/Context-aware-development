# Iteration record (ContextOS) - machine-parsed YAML.
# Learning notes (added):
# - Why it matters: this is the handoff artifact for a unit of work (objective -> changes -> outcome).
# - Edge case: only one `in_progress` iteration is allowed; close before starting another.
# - Verification: regenerate `Iterations/index.md` via `cad iter index` after adding new records, then run `cad check`.

id: ITER-007
objective: Stabilize cache policy semantics and modularize cad ctx CLI implementation
status: completed
goals_served:
  - GOAL-001
decisions_created:
  - DEC-015
components_touched:
  - COMP-014
  - COMP-003
  - COMP-012
context_updated: []
start_state: {}
changes:
  files:
    - src/runtime/cachePolicy.ts
    - src/runtime/contextCache.ts
    - src/runtime/contextIndexCache.ts
    - src/cli.ts
    - src/cli/contextCommands.ts
    - src/cli/context/common.ts
    - src/cli/context/searchCommands.ts
    - src/cli/context/packageCommands.ts
    - src/cli/context/indexCacheCommands.ts
    - src/cli/context/suggestFeedbackCommands.ts
    - src/cli/context/doctorCommands.ts
    - src/cli/context/evalTuneCommands.ts
    - src/cli/context/valueCommands.ts
    - src/cad-sdk/contextProvider.ts
    - test/cachePolicy.test.ts
    - test/contextCache.test.ts
end_state: {}
outcome:
  success: true
  unexpected_results: []
timestamps:
  started: 2026-02-12
  completed: 2026-02-12
tags:
  - cache-policy
  - cli
  - modularity
  - sdk
notes: Introduces a unified read-only cache policy that prevents derived artifact writes, and refactors `cad ctx` CLI into command-group modules for maintainability.

