# `cad` CLI Reference (ContextOS)

This document is a **verifiable reference** based on `cad --help` output and current CLI implementation.

> Tip: install the npm package and use `cad ...`. If you're running from a repo checkout, use
> `node dist/cli.js ...` after `npm run build`, or `npx tsx src/cli.ts ...` for dev.

## Global

```text
cad [command]
```

Commands:

- `ctx` - manage context units in `Context/`
- `goal` - manage goals registry
- `dec` / `decision` - manage decision history
- `inv` - invariants validation + checks
- `comp` / `component` - manage component registry
- `iter` / `iteration` - iteration memory records + index
- `metrics` / `stats` - local analytics summary
- `bundle` / `share` - export/import portable JSON bundle
- `check` - shortcut for `cad inv check`

## `cad ctx`

Context units live under `Context/` (default root). Each unit is a YAML document stored in a `.md` file.

Subcommands:

### `cad ctx list`

List all context units.

Options:

- `--root <path>` - context store root (default: `./Context`)
- `--json` - JSON output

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

"Semantic-ish" vector search using deterministic hashed embeddings.

Options:

- `--root <path>`
- `--limit <n>` (default: `10`)
- `--dims <n>` embedding dimensions (default: `512`)
- `--profile <name>` named retrieval profile for semsearch settings
- `--profile-file <path>` profile document path (default: `docs/eval/profiles/retrieval-profiles.yml`)
- `--include-deprecated`
- `--diagnostics` include query token count, dims, and raw ranking scores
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
- `--layer <n>` retrieval depth 1-4 (default: `3`)
- `--budget <chars>` character budget, applied to YAML size (default: `4000`)
- `--max-units <n>` (default: `20`)
- `--profile <name>` named retrieval profile for package settings
- `--profile-file <path>` profile document path (default: `docs/eval/profiles/retrieval-profiles.yml`)
- `--w-core-type <n>` score weight for core type matches (default: `100`)
- `--w-core-applies <n>` score weight for broad `applies_to` matches (default: `60`)
- `--w-goal <n>` score weight for goal-linked context matches (default: `90`)
- `--w-component <n>` score weight for component-linked matches (default: `70`)
- `--w-task-token <n>` score weight per matched task token (default: `10`)
- `--w-related <n>` score weight for related-context expansion (default: `30`)
- `--strategy <name>` retrieval strategy: `legacy|hybrid-v2` (default: `legacy`)
- `--hybrid-lexical-rarity <n>` override hybrid lexical rarity boost
- `--hybrid-related-proximity <n>` override hybrid related-proximity boost
- `--include-deprecated`
- `--diagnostics` include normalized score breakdowns and exclusion reasons (`deprecated|budget|max_units|not_matched`)
- `--format <fmt>`: `summary|ids|yaml` (default: `summary`)
- `--root <path>`
- `--json`

### `cad ctx suggest`

Generate proactive context suggestions from git-derived change signals.

Options:

- `--from-diff` use staged+unstaged git diff instead of status
- `--since <ref>` compare `ref..HEAD`
- `--component <id...>` filter suggestions to specific component IDs
- `--dir <path>` suggestion store root (default: `.cad/suggestions`)
- `--json`

Subcommands:

- `cad ctx suggest list` - options: `--status <open|applied|dismissed>`, `--dir <path>`, `--json`
- `cad ctx suggest apply <id>` - options: `--root <path>`, `--dir <path>`, `--no-index`, `--json`
- `cad ctx suggest dismiss <id>` - options: `--reason <text>`, `--dir <path>`, `--json`

### `cad ctx feedback`

Record retrieval outcome feedback for adaptive local tuning.

Subcommands:

- `cad ctx feedback add`
  - required: `--task <text>`
  - options: `--accepted <id...>`, `--rejected <id...>`, `--profile <name>`, `--strategy <legacy|hybrid-v2>`, `--top-k <n>`, `--notes <text>`, `--file <path>`, `--json`
- `cad ctx feedback summary`
  - options: `--file <path>`, `--json`

### `cad ctx doctor`

Run context quality guardrails and report findings for:

- sparse / low-signal units,
- weak `related` link coverage,
- stale repository evidence references,
- overlong statements.

Options:

- `--root <path>`
- `--max-findings <n>`
- `--json`

### `cad ctx eval`

Run retrieval evaluation against a YAML suite and emit macro/ per-case metrics for package and semantic search.

Options:

- `--suite <path>` (required) path to suite YAML
- `--mode <mode>`: `package|semsearch|both` (default: `both`)
- `--top-k <n>` (default: `10`)
- `--package-profile <name>` named retrieval profile for package evaluation
- `--semsearch-profile <name>` named retrieval profile for semsearch evaluation
- `--profile-file <path>` profile document path (default: `docs/eval/profiles/retrieval-profiles.yml`)
- `--goal-file <path>` optional goals registry override
- `--root <path>` context store root (default: `./Context`)
- `--json`
- `--out <file>` write full JSON report

Output includes `precision@k`, `recall@k`, and `MRR@k` (macro-averaged and per-case).
Extended report fields include `per_tag_macro`, `zero_hit_case_ids`, and `hardest_cases`.

### `cad ctx tune`

Tune retrieval profiles against an evaluation suite using deterministic ranking:
maximize `recall@k`, then `MRR@k`, then `precision@k`.

Options:

- `--suite <path>` (required) path to suite YAML
- `--out <file>` (required) write JSON tuning report
- `--mode <mode>`: `package|semsearch|both` (default: `both`)
- `--top-k <n>` (default: `10`)
- `--profile-file <path>` optional candidate profile document
- `--feedback-file <path>` optional retrieval feedback JSONL file
- `--goal-file <path>` optional goals registry override
- `--root <path>` context store root (default: `./Context`)
- `--json`

Compatibility note:

- New retrieval flags are additive and opt-in; default behavior/output remains unchanged unless new flags are passed.

## `cad goal`

Goals live in `agent-cognition-research/registries/goals_registry.md` inside a YAML code fence under `## Current Goals`.

Subcommands:

- `list` - options: `--file <path>`, `--json`
- `get <id>` - options: `--file <path>`, `--json`
- `validate` - options: `--file <path>`
- `add` - options: `--from <file>`, `--file <path>`, `--id <id>`
- `update <id>` - options: `--from <file>`, `--file <path>`

## `cad dec` / `cad decision`

Decision history lives in `agent-cognition-research/registries/decision_history.md` under `## Current Decision History`.

Subcommands:

- `list` - options: `--file <path>`, `--json`
- `get <id>` - options: `--file <path>`, `--json`
- `validate` - options: `--file <path>`
- `add` - options: `--from <file>`, `--file <path>`, `--id <id>`

## `cad inv`

Invariants live in `agent-cognition-research/registries/invariants_registry.md` under `## Current Invariants`.

Subcommands:

- `list` - options: `--file <path>`, `--json`
- `get <id>` - options: `--file <path>`, `--json`
- `validate` - options: `--file <path>`
- `check` - options: `--json`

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

- `list` - options: `--file <path>`, `--json`
- `get <id>` - options: `--file <path>`, `--json`
- `search <query>` - options: `--file <path>`, `--json`
- `validate` - options: `--file <path>`
- `audit` - options: `--file <path>`, `--repo-root <path>`, `--json`
- `graph` - options: `--file <path>`, `--format <mermaid|json>`, `--out <file>`
- `add` - options: `--from <file>`, `--file <path>`, `--id <id>`
- `update <id>` - options: `--from <file>`, `--file <path>`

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

- `list` - options: `--root <path>`, `--json`
- `get <id>` - options: `--root <path>`, `--json`
- `validate` - options: `--root <path>`
- `index` - options: `--root <path>`
- `add` - options: `--from <file>`, `--root <path>`, `--id <id>`, `--no-index`

## `cad metrics` / `cad stats`

Computes a local "health" snapshot from all stores.

Options:

- `--json`
- `--today <date>` override today (YYYY-MM-DD) for staleness metrics
- `--overdue <n>` max overdue context units to list (text output; default `10`)
- `--include-deprecated-context` include deprecated context units in overdue-review calculation

## `cad perf`

### `cad perf bench`

Run local warm-read benchmark for core workflows (`ctx list`, `ctx package`, `ctx semsearch`, `metrics`, `check`).

Options:

- `--iterations <n>` measured iterations per operation (default: `20`)
- `--warmup <n>` warmup iterations per operation (default: `5`)
- `--assert-p95 <ms>` fail if any operation `p95` exceeds threshold
- `--json`
- `--out <file>` write full JSON report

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

### "Not found" IDs

- ensure the store files are present and parseable,
- run `cad check` to surface schema/index failures.

### Registry parsing failures

These stores parse YAML from specific code fences (by heading). If you change the headings or fence languages, parsing will fail.
See `docs/SCHEMA_REFERENCE.md` for exact file/heading requirements.
