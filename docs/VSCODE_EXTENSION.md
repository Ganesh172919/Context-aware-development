---
doc_id: DOC-VSCODE-EXTENSION
owner: ContextOS Maintainers
audience:
  - engineer
  - maintainer
status: active
last_verified: 2026-03-01
review_cycle_days: 30
source_of_truth: narrative
depends_on: []
---

# VS Code Extension Scaffold (ContextOS)

This repository includes a minimal VS Code extension scaffold under `context-ide/vscode/`.
Its design intent is to provide ergonomics and discoverability without duplicating core logic:

> The extension shells out to `cad`. The CLI remains the single source of truth.

---

## What it currently does

The extension contributes commands like:

- "ContextOS: Run Local Agent (Staged)"
- "ContextOS: List Local Runs"
- "ContextOS: Show Run Diff"
- "ContextOS: Apply Run Patch"
- "ContextOS: Run Invariant Check"
- "ContextOS: Search Context Units"
- "ContextOS: Show Review Due"
- "ContextOS: Show Portfolio Report"
- "ContextOS: Warm Context Caches"
- "ContextOS: Show Context Cache Status"
- "ContextOS: Clear Context Caches"
- "ContextOS: Show Metrics"
- "ContextOS: Show Component Registry Status"
- "ContextOS: Show Component Dependency Graph"
- "ContextOS: Build Context Package"
- "ContextOS: Build Context Package (Profile-Aware)"
- "ContextOS: Build Context Package for Active File"
- "ContextOS: Open Context Index"
- "ContextOS: Run Goal Doctor"
- "ContextOS: Run Context Doctor"
- "ContextOS: Run Retrieval Eval"
- "ContextOS: Run Retrieval Tune"
- "ContextOS: Compare Retrieval Report"
- "ContextOS: Run Local Performance Bench"
- "ContextOS: Start Task Session"
- "ContextOS: Checkpoint Task Session"
- "ContextOS: Close Task Session"
- "ContextOS: Generate Context Suggestions"
- "ContextOS: Triage Context Suggestions"
- "ContextOS: Apply Context Suggestion"
- "ContextOS: Record Retrieval Feedback"

These commands call the CLI and render output in VS Code.

Notable UX behaviors (recent additions):

- **Review-first local agent runs**:
  - Runs staged by default (isolated workspace) and writes artifacts under `.cad/runs/<runId>/`.
  - Applying changes to the project root requires an explicit "Apply Run Patch" confirmation.
- **Goal Doctor**: shows a findings quick-pick and navigates to the most relevant file:
  - goal registry (`goals_registry.md`) for missing/broken links,
  - context unit files for overdue linked context.
- **Review Due**: shows due/overdue review entries and opens the selected context file.
- **Suggestion Inbox**: supports bulk triage (`open -> applied|dismissed`) with ranked picks, preview of rationale/draft, and one-click follow-up from generation/checkpoint flows.

---

## Build and run (developer workflow)

Build the extension:

```powershell
npm run vscode:build
```

Debug it:

- Open the repo in VS Code
- Run: **Run ContextOS VS Code Extension** (configured in `.vscode/launch.json`)

---

## How CLI resolution works

The extension resolves a project root first, then finds `cad`:

1. Walk up from the active editor’s workspace folder until `.cad/project.json` is found.
   - Fallback: the first workspace folder if no editor is active.
2. Use that discovered root as command `cwd` and pass `--project-root <root>` explicitly.

Then it attempts to find a working `cad` command in this order:

1. `contextos.cadCommand` setting (explicit override)
2. project-root-local `dist/cli.js` (if present and built)
3. project-root-local `node_modules/.bin/cad` (if installed as a dependency)

If you see "cad not found" failures, set `contextos.cadCommand` explicitly.

---

## Extension settings

- `contextos.cadCommand`: explicit `cad` command path override.
- `contextos.retrievalProfileFile`: retrieval profile document path used for profile-aware commands.
- `contextos.defaultPackageProfile`: default package profile name.
- `contextos.defaultSemsearchProfile`: default semsearch profile name.

---

## Error handling

The extension attempts to parse structured CLI error envelopes (JSON) and surfaces clearer notifications when available. Non-structured stderr output still appears in the ContextOS output channel.

---

## Design constraints (why it shells out)

Shelling out avoids a common failure mode in agent tooling:

- duplicated business logic in two places (CLI and extension),
- inconsistent behavior and validation rules,
- drift over time.

With this architecture:

- the CLI owns parsing, validation, and invariants,
- the extension is a UI/UX wrapper.

---

## Learning Notes (Added)

### Adding a new extension command (recommended workflow)

Because the extension is a thin wrapper, the safest sequence is:

1. Add/adjust the CLI command first (with tests).
2. Update `docs/CLI_REFERENCE.md` (regenerate help snapshots if needed).
3. Add an extension command that shells out to the CLI and renders the result.

This keeps correctness in one place and reduces long-term maintenance burden.

### Practical troubleshooting tips

- If a command works in terminal but not in the extension, compare:
  - the resolved `cad` command path (`contextos.cadCommand`),
  - the working directory / project root discovery,
  - and environment variables (error format, profiles).

- Prefer `--json` output for extension features that need to parse results reliably.
