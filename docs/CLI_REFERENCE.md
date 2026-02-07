# `cad` CLI Reference (ContextOS)

This document is a **verifiable reference** based on `cad --help` output and current CLI implementation.

> Tip: install the npm package and use `cad ...`. If you're running from a repo checkout, use
> `node dist/cli.js ...` after `npm run build`, or `npx tsx src/cli.ts ...` for dev.

## Global

```text
cad [command]
```

Commands:

- `ctx` â€” manage context units in `Context/`
- `goal` â€” manage goals registry
- `dec` / `decision` â€” manage decision history
- `inv` â€” invariants validation + checks
- `comp` / `component` â€” manage component registry
- `iter` / `iteration` â€” iteration memory records + index
- `metrics` / `stats` â€” local analytics summary
- `bundle` / `share` â€” export/import portable JSON bundle
- `check` â€” shortcut for `cad inv check`

## `cad ctx`

Context units live under `Context/` (default root). Each unit is a YAML document stored in a `.md` file.

Subcommands:

### `cad ctx list`

List all context units.

Options:

- `--root <path>` â€” context store root (default: `./Context`)
- `--json` â€” JSON output

### `cad ctx get <id>`

Fetch a context unit by ID (e.g., `CTX-001`).

Options:

- `--root <path>`
- `--json`

### `cad ctx validate`

Validate all units against schema.

Options:

- `--root <path>`

### `cad ctx search <query>`

Simple full-text search across fields.

Options:

- `--root <path>`
- `--json`

### `cad ctx semsearch <query>`

â€œSemantic-ishâ€ vector search using deterministic hashed embeddings.

Options:

- `--root <path>`
- `--limit <n>` (default: `10`)
- `--dims <n>` embedding dimensions (default: `512`)
- `--include-deprecated`
- `--json`

### `cad ctx add`

Add a new context unit from a YAML file (draft schema). Auto-assigns the next `CTX-XXX` unless overridden.

Options:

- `--from <file>` YAML document file (exactly 1 YAML doc)
- `--root <path>`
- `--id <id>` override ID
- `--out <file>` write to a specific output file (default: `Context/units/<id>.md`)
- `--no-index` do not regenerate `Context/index.md`

### `cad ctx update <id>`

Replace an existing context unit from a YAML file.

Options:

- `--from <file>`
- `--root <path>`
- `--no-index`

### `cad ctx deprecate <id>`

Mark a unit as deprecated (updates validity + review dates and appends rationale if provided).

Options:

- `--reviewed <date>` (YYYY-MM-DD) writes `validity.reviewed`
- `--last-reviewed <date>` (YYYY-MM-DD) writes `last_reviewed`
- `--reason <text>` appends to `rationale`
- `--root <path>`
- `--no-index`

### `cad ctx index`

Regenerate `Context/index.md` from stored units.

Options:

- `--root <path>`

### `cad ctx package [task]`

Build a minimal, budgeted context package for a task/goal (used for prompt injection or agent runtime loading).

Options:

- `--task <text>` override positional task
- `--goal <id...>` goal IDs to anchor retrieval (default: active goals)
- `--goal-file <path>` goals registry file path
- `--component <id...>` component IDs to anchor retrieval
- `--layer <n>` retrieval depth 1â€“4 (default: `3`)
- `--budget <chars>` character budget, applied to YAML size (default: `4000`)
- `--max-units <n>` (default: `20`)
- `--include-deprecated`
- `--format <fmt>`: `summary|ids|yaml` (default: `summary`)
- `--root <path>`
- `--json`

## `cad goal`

Goals live in `agent-cognition-research/registries/goals_registry.md` inside a YAML code fence under `## Current Goals`.

Subcommands:

- `list` â€” options: `--file <path>`, `--json`
- `get <id>` â€” options: `--file <path>`, `--json`
- `validate` â€” options: `--file <path>`
- `add` â€” options: `--from <file>`, `--file <path>`, `--id <id>`
- `update <id>` â€” options: `--from <file>`, `--file <path>`

## `cad dec` / `cad decision`

Decision history lives in `agent-cognition-research/registries/decision_history.md` under `## Current Decision History`.

Subcommands:

- `list` â€” options: `--file <path>`, `--json`
- `get <id>` â€” options: `--file <path>`, `--json`
- `validate` â€” options: `--file <path>`
- `add` â€” options: `--from <file>`, `--file <path>`, `--id <id>`

## `cad inv`

Invariants live in `agent-cognition-research/registries/invariants_registry.md` under `## Current Invariants`.

Subcommands:

- `list` â€” options: `--file <path>`, `--json`
- `get <id>` â€” options: `--file <path>`, `--json`
- `validate` â€” options: `--file <path>`
- `check` â€” options: `--json`

## `cad check`

Shortcut for `cad inv check`. Useful for CI and PR gating.

Checks include:

- registry parseability and schema validation,
- generated index drift (`Context/index.md`, `Iterations/index.md`),
- iteration link integrity (goal/decision/component/context IDs),
- component registry coverage audit (INV-003),
- architectural module-boundary checks for core stores.

Options:

- `--json`

## `cad comp`

Component registry lives in `agent-cognition-research/registries/component_registry.md` in three YAML code fences:

- `### Active Components`
- `### Proposed Components`
- `### Deprecated Components`

Subcommands:

- `list` â€” options: `--file <path>`, `--json`
- `get <id>` â€” options: `--file <path>`, `--json`
- `search <query>` â€” options: `--file <path>`, `--json`
- `validate` â€” options: `--file <path>`
- `audit` — options: `--file <path>`, `--repo-root <path>`, `--json`
- `graph` — options: `--file <path>`, `--format <mermaid|json>`, `--out <file>`
- `add` â€” options: `--from <file>`, `--file <path>`, `--id <id>`
- `update <id>` â€” options: `--from <file>`, `--file <path>`

## `cad iter`

Iteration records live under `Iterations/units/ITER-XXX.md` as YAML documents.

Subcommands:

### `cad iter start`

Start a new iteration record and optionally capture a git snapshot.

Options:

- `--objective <text>` (required)
- `--root <path>` iterations root (default `./Iterations`)
- `--goal <id...>` goals served (repeatable)
- `--component <id...>` components touched (repeatable)
- `--tag <tag...>` tags (repeatable)
- `--notes <text>` optional notes
- `--no-index` do not regenerate `Iterations/index.md`

### `cad iter end <id>`

Complete an in-progress record and optionally capture git snapshot.

Options:

- `--success <true|false>` (required)
- `--root <path>`
- `--decision <id...>` decisions created (repeatable)
- `--context <id...>` context updated (repeatable)
- `--notes <text>`
- `--no-index`

### Other iteration commands

- `list` â€” options: `--root <path>`, `--json`
- `get <id>` â€” options: `--root <path>`, `--json`
- `validate` â€” options: `--root <path>`
- `index` â€” options: `--root <path>`
- `add` â€” options: `--from <file>`, `--root <path>`, `--id <id>`, `--no-index`

## `cad metrics` / `cad stats`

Computes a local â€œhealthâ€ snapshot from all stores.

Options:

- `--json`
- `--today <date>` override today (YYYY-MM-DD) for staleness metrics
- `--overdue <n>` max overdue context units to list (text output; default `10`)
- `--include-deprecated-context` include deprecated context units in overdue-review calculation

## `cad bundle`

Portable sharing for multi-agent handoff.

### `cad bundle export`

Options:

- `--out <file>` (default `cad-bundle.json`)

### `cad bundle import`

Options:

- `--from <file>` (required)
- `--dry-run` print changes without writing
- `--no-index` do not regenerate `Context/index.md` or `Iterations/index.md`

## Troubleshooting

### â€œNot foundâ€ IDs

- ensure the store files are present and parseable,
- run `cad check` to surface schema/index failures.

### Registry parsing failures

These stores parse YAML from specific code fences (by heading). If you change the headings or fence languages, parsing will fail.
See `docs/SCHEMA_REFERENCE.md` for exact file/heading requirements.
