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
