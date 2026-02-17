# ContextOS (VS Code) - Scaffold

This is a minimal VS Code extension scaffold for ContextOS.

It shells out to the local `cad` CLI to:

- run `cad inv check`
- search context units
- show `cad metrics`
- audit component registry coverage (`cad comp audit --json`)
- render component dependency graph (`cad comp graph --format mermaid`)
- build a budgeted context package
- build a profile-aware context package (`cad ctx package --profile ...`)
- build a context package for the active file (infers a component from `component_registry.md`)
- run retrieval evaluation (`cad ctx eval`)
- run retrieval profile tuning (`cad ctx tune`)
- compare retrieval report against baseline (`scripts/check-retrieval-regression.mjs`)
- run local performance benchmark (`cad perf bench`)
- triage context suggestions in bulk (`cad ctx suggest list/apply/dismiss`)

It also shows active goals in the VS Code status bar (from `goals_registry.md`).

## Local development

1. In the repo root:
   - `npm install`
   - `npm run build`
   - `npm run vscode:build`
2. Open this repo in VS Code.
3. Run the extension via the VS Code "Run and Debug" view (Extension Development Host).

## Configuration

- `contextos.cadCommand`: optional path to `cad` (otherwise uses `dist/cli.js` or `node_modules/.bin/cad` in the workspace).
- `contextos.retrievalProfileFile`: retrieval profile YAML path for profile-aware commands.
- `contextos.defaultPackageProfile`: default package profile name.
- `contextos.defaultSemsearchProfile`: default semsearch profile name.

## Error handling

The extension requests structured CLI errors (`CAD_ERROR_FORMAT=json`) and surfaces parsed messages when available.
If stderr is not valid error-envelope JSON, it falls back to the first stderr/stdout line.

---

## Learning Notes (Added)

### Why the extension shells out (and why thatâ€™s intentional)

This scaffold keeps “source of truth” logic in one place (the CLI + stores). Benefits:

- **No logic drift** between IDE and CLI (validation/retrieval rules stay centralized).
- **Deterministic behavior**: the extension is mostly orchestration + UI, not a second implementation.
- **Easier testing**: correctness lives in `src/` and `test/`, not in extension host integration code.

### How `cad` resolution works (practical)

The extension needs to locate a runnable `cad` command. Typical resolution order:

1. `contextos.cadCommand` (explicit user setting)
2. local build output (`node dist/cli.js`) when running from this repo
3. workspace bin (`node_modules/.bin/cad`) when installed as a dependency

If you see “command not found” or stale behavior, itâ€™s often because `dist/` is out of date:

```powershell
npm run build
```

### Debugging workflow (step-by-step)

1. Build both the CLI and extension output:

```powershell
npm run build
npm run vscode:build
```

2. Launch **Run ContextOS VS Code Extension** in VS Code.
3. Open the **Output** panel and select the extension channel.
4. If a command fails, re-run the underlying CLI command directly in a terminal to get full diagnostics:

```powershell
node dist/cli.js check --json
```

### Common edge cases

- **Windows sandbox spawn restrictions**: if spawning subprocesses is blocked, prefer `node dist/cli.js ...` over `npx tsx ...`.
- **Repo root detection**: many commands discover the project root via `.cad/project.json`; if you open a subfolder,
  set `contextos.cadCommand` or run with `cad --project-root <path> ...`.
- **Generated artifact drift**: IDE commands that depend on indexes/registries may fail until you run `cad check` and regenerate indexes.
