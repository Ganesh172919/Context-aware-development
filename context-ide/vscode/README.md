# ContextOS For VS Code

The VS Code extension is a thin wrapper over the stable `cad` CLI. It exists to make common ContextOS workflows available inside the editor without duplicating retrieval, validation, or agent logic in extension-host code.

## Design Rules

- Stable workflows call stable CLI commands and render their structured output.
- The extension does not own product logic that already exists in the CLI.
- Daemon-backed or proactive IDE behaviors are experimental and should stay clearly isolated from default commands.

## Core Workflows

- run invariant and repo health checks
- search context units
- build context packages
- run retrieval evals and tuning flows
- manage staged local-agent runs
- surface metrics, cache status, and context suggestions

## Local Development

```powershell
npm install
npm run build
npm run vscode:package
```

Then open the repository in VS Code and launch the extension development host from `.vscode/launch.json`.

## Configuration

- `contextos.cadCommand`: optional override for the local `cad` executable
- `contextos.retrievalProfileFile`: profile file for profile-aware retrieval flows
- `contextos.defaultPackageProfile`: default package profile
- `contextos.defaultSemsearchProfile`: default semantic-search profile
- `contextos.enableExperimentalFeatures`: enables daemon-backed and proactive IDE features

## Troubleshooting

- If commands fail unexpectedly, rebuild the CLI first with `npm run build`.
- If the extension cannot locate `cad`, set `contextos.cadCommand`.
- If a workflow already exists in the CLI, fix the CLI contract rather than forking logic inside the extension.
