# ContextOS (VS Code) - Scaffold

This is a minimal VS Code extension scaffold for ContextOS.

It shells out to the local `cad` CLI to:

- run `cad inv check`
- search context units
- show `cad metrics`
- build a budgeted context package
- build a context package for the active file (infers a component from `component_registry.md`)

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
