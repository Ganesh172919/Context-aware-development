# Iteration record (ContextOS) - machine-parsed YAML.
# Learning notes (added):
# - Why it matters: this is the handoff artifact for a unit of work (objective -> changes -> outcome).
# - Edge case: only one `in_progress` iteration is allowed; close before starting another.
# - Verification: regenerate `Iterations/index.md` via `cad iter index` after adding new records, then run `cad check`.

id: ITER-008
objective: Upgrade VS Code extension workflows (multi-root root resolution + review/portfolio navigation)
status: completed
goals_served:
  - GOAL-001
decisions_created: []
components_touched:
  - COMP-009
context_updated: []
start_state: {}
changes:
  files:
    - context-ide/vscode/src/extension.ts
    - context-ide/vscode/package.json
    - docs/VSCODE_EXTENSION.md
end_state: {}
outcome:
  success: true
  unexpected_results: []
timestamps:
  started: 2026-02-12
  completed: 2026-02-12
tags:
  - ide
  - vscode
  - ux
notes: Adds multi-root workspace awareness and new commands for review due and portfolio reporting; improves goal doctor UX with navigable findings.

