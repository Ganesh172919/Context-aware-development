# VS Code Extension Scaffold (ContextOS)

This repository includes a minimal VS Code extension scaffold under `context-ide/vscode/`.
Its design intent is to provide **ergonomics and discoverability** without duplicating logic:

> The extension shells out to `cad`. The CLI remains the single source of truth.

---

## What it currently does

The extension contributes commands like:

- “ContextOS: Run Invariant Check”
- “ContextOS: Search Context Units”
- “ContextOS: Show Metrics”
- “ContextOS: Show Component Registry Status”
- “ContextOS: Show Component Dependency Graph”
- “ContextOS: Build Context Package”
- “ContextOS: Build Context Package for Active File”
- “ContextOS: Open Context Index”

These commands call the CLI and render output in VS Code.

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

The extension attempts to find a working `cad` command in this order:

1. `contextos.cadCommand` setting (explicit override)
2. workspace-local `dist/cli.js` (if present and built)
3. workspace-local `node_modules/.bin/cad` (if installed as a dependency)

If you see “cad not found” failures, set `contextos.cadCommand` explicitly.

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

## Future extension roadmap (proposal)

Possible next steps that stay aligned with the repo’s philosophy:

1. **Schema-aware editing assistance**
   - YAML snippets for context units
   - schema-driven validation diagnostics
2. **Registry guardrails**
   - highlight anchor headings and YAML fences
   - warn if a user inserts another ```yaml fence in unsafe positions
3. **Inline “context package preview”**
   - show the output of `cad ctx package` alongside the active file
4. **Iteration workflow UI**
   - start/end iteration commands with templates and status bar display

All of these should remain thin wrappers around CLI commands.
