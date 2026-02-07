# Configuration Manual (ContextOS)

ContextOS is deliberately **configuration-light**. Most behavior is defined by repository structure and validated file formats.

## Node / build configuration

- TypeScript config: `tsconfig.json`
  - `module`/`moduleResolution`: `NodeNext` (ESM output)
  - strictness: `strict: true`, `noUncheckedIndexedAccess: true`, `exactOptionalPropertyTypes: true`
- CI workflow: `.github/workflows/ci.yml` (Node 22, `npm ci`, `npm run build`, `node dist/cli.js check`, `npm test`, VS Code build)

## CLI configuration (paths)

Most CLI commands support overriding file locations.

### Context store root

Commands:

- `cad ctx ...`

Option:

- `--root <path>` (default `./Context`)

Use cases:

- running ContextOS against a different context store directory,
- testing or experimenting with separate context roots.

### Goals registry path

Commands:

- `cad goal ...`
- `cad ctx package` (via `--goal-file`)

Options:

- `cad goal`: `--file <path>` (default `agent-cognition-research/registries/goals_registry.md`)
- `cad ctx package`: `--goal-file <path>` (same default)

### Decision history path

Commands:

- `cad dec ...`

Option:

- `--file <path>` (default `agent-cognition-research/registries/decision_history.md`)

### Invariants registry path

Commands:

- `cad inv ...`

Option:

- `--file <path>` (default `agent-cognition-research/registries/invariants_registry.md`)

### Component registry path

Commands:

- `cad comp ...`

Option:

- `--file <path>` (default `agent-cognition-research/registries/component_registry.md`)

### Iterations root

Commands:

- `cad iter ...`

Option:

- `--root <path>` (default `./Iterations`)

## Output configuration

Many commands support:

- `--json` to emit JSON suitable for tooling/agents.

`cad ctx package` supports:

- `--format summary|ids|yaml`

## VS Code extension configuration

The VS Code extension scaffold contributes a single setting:

- `contextos.cadCommand` (string; default empty)

Behavior:

- if set, the extension uses that as the executable,
- else it tries:
  1. `node dist/cli.js` (if present),
  2. `node_modules/.bin/cad` in the workspace.

See `context-ide/vscode/README.md` for local development instructions.

## Editor schema validation (Context Units)

The repo contains a JSON Schema artifact:

- `schemas/context-unit.schema.json`

You can wire this into your editor to validate context unit YAML (or YAML-to-JSON projections), depending on editor capabilities.
