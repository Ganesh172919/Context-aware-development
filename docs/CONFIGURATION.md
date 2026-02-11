---
doc_id: DOC-CONFIGURATION
owner: ContextOS Maintainers
audience:
  - engineer
  - maintainer
status: active
last_verified: 2026-02-10
review_cycle_days: 30
source_of_truth: narrative
depends_on:
  - docs/CLI_REFERENCE.md
  - context-ide/vscode/package.json
---

# Configuration Manual (ContextOS)

ContextOS is configuration-light and local-first. Most behavior is driven by repository structure, CLI flags, and validated schemas.

## Node and Build Configuration

- TypeScript config: `tsconfig.json`
- Node runtime: `>=20` (`package.json`)
- CI matrix: Node 20 and 22 on Ubuntu/Windows/macOS (`.github/workflows/ci.yml`)

## CLI Path and Profile Configuration

### Context Store Root

Commands: `cad ctx ...`

- `--root <path>` (default `./Context`)

### Goals Registry Path

Commands:

- `cad goal ...` via `--file`
- `cad ctx package` / `cad ctx eval` / `cad ctx tune` via `--goal-file`

Default: `agent-cognition-research/registries/goals_registry.md`

### Decision, Invariant, and Component Registry Paths

Commands:

- `cad dec ... --file <path>`
- `cad inv ... --file <path>`
- `cad comp ... --file <path>`

Defaults are the corresponding files in `agent-cognition-research/registries/`.

### Iteration Root

Commands: `cad iter ... --root <path>`

Default: `./Iterations`.

### Retrieval Profiles

Commands:

- `cad ctx package --profile <name> --profile-file <path>`
- `cad ctx semsearch --profile <name> --profile-file <path>`
- `cad ctx eval --package-profile <name> --semsearch-profile <name>`
- `cad ctx tune --profile-file <path>`

Default profile file: `docs/eval/profiles/retrieval-profiles.yml`.

### Suggestions and Feedback Local Stores

- suggestions: `cad ctx suggest --dir <path>` (default `.cad/suggestions`)
- feedback: `cad ctx feedback ... --file <path>` (default `.cad/feedback/events.jsonl`)
- task sessions: `cad metrics --sessions-dir <path>` (default `.cad/task-sessions`)
- productivity events: `cad metrics --analytics-file <path>` (default `.cad/analytics/events.jsonl`)

## Output Configuration

Common output flags:

- `--json` for machine-readable output
- `cad ctx package --format summary|ids|yaml`

## VS Code Extension Configuration

Extension settings:

- `contextos.cadCommand`
- `contextos.retrievalProfileFile`
- `contextos.defaultPackageProfile`
- `contextos.defaultSemsearchProfile`

See `docs/VSCODE_EXTENSION.md` for runtime resolution order and UX behavior.

## Docs-System Configuration

Phased docs checks:

- sprint-a advisory: `npm run docs:check`
- sprint-b mixed enforcement: `npm run docs:verify`

Related docs:

- `docs/DOCS_STANDARDS.md`
- `docs/DOCS_GOVERNANCE.md`

## Editor Validation

Available schema artifacts:

- `schemas/context-unit.schema.json`
- `schemas/context-suggestion.schema.json`
- `schemas/doc-metadata.schema.json`
- `schemas/doc-traceability.schema.json`
