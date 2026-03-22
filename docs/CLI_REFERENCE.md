---
doc_id: DOC-CLI-REFERENCE
owner: ContextOS Maintainers
audience:
  - engineer
  - maintainer
status: active
last_verified: 2026-03-21
review_cycle_days: 30
source_of_truth: hybrid
depends_on: []
---

# `cad` CLI Reference (ContextOS)

This document is a **verifiable reference** based on `cad --help` output and current CLI implementation.

> Tip: install the npm package and use `cad ...`. If you're running from a repo checkout, use
> `node dist/cli.js ...` after `npm run build`, or `npx tsx src/cli.ts ...` for dev.

## Global

```text
cad [options] [command]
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
- `perf` - local benchmark harness for scale/retrieval workflows
- `graph` - typed cognition graph tools
- `plan` - deterministic task planning tools
- `task` - task session workflow automation
- `init` - bootstrap ContextOS scaffolding in a repository
- `gate` - CI governance wrapper for invariant/docs checks
- `support` - local support artifact export (anonymized)
- `ops` - maintainer operations and evidence tooling
- `cloud` - Cloud sync + metrics upload (optional)
- `agent` - autonomous agent workflows (Cloud + local review-first runs)
- `optimize` - token-waste and optimization reports for local agent runs
- `runner` - runner execution daemon and configs (Cloud)
- `check` - shortcut for `cad inv check`

### Project root resolution (monorepo/subdir-friendly)

Most `cad` commands resolve store paths relative to a discovered **project root**:

1. `cad --project-root <path> ...` (note: place this before the subcommand)
2. `CAD_PROJECT_ROOT` env var
3. Walk up from `cwd` to find `.cad/project.json`
4. Fallback: `cwd`

The manifest file `.cad/project.json` (schema v1) defines the default relative locations of:
`Context/`, `Iterations/`, and `agent-cognition-research/registries/`.

### Cache policy (read-write vs read-only)

ContextOS writes derived artifacts under `.cad/cache/**` by default (store snapshots and retrieval/search caches).

Resolution order:

1. `cad --cache-policy <read-write|read-only> ...` (note: place this before the subcommand)
2. `CAD_CACHE_POLICY` env var
3. default: `read-write`

Notes:

- `read-only` prevents cache writes; commands fall back to in-memory computation when possible.
- Some explicit cache commands (warm/clear/gc) may error in `read-only` mode because they require writes/deletes.
- Some subcommands also accept `--cache-policy` to override for that invocation.

## `cad ctx`

Context units live under `Context/` (default root). Each unit is a YAML document stored in a `.md` file.

Subcommands:

### `cad ctx list`

List all context units.

Options:

- `--root <path>` - context store root (default: `./Context`)
- `--load-mode <mode>`: `full|index|auto` (default: `auto`)
- `--no-cache` disable persistent cache lookup for this run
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

Lexical search across context units.

Modes:

- `contains` (default): simple match, stable ordering
- `bm25`: deterministic ranked search (with optional diagnostics)

Options:

- `--mode <contains|bm25>` (default: `contains`)
- `--root <path>`
- `--load-mode <mode>`: `full|index|auto` (default: `auto`, used by `bm25`)
- `--limit <n>` (default: `10`)
- `--include-deprecated`
- `--diagnostics` include ranked-search diagnostics (BM25)
- `--no-cache` disable persistent cache lookup for this run
- `--cache-policy <read-write|read-only>` (default: `CAD_CACHE_POLICY` or `read-write`)
- `--json`

### `cad ctx semsearch <query>`

"Semantic-ish" vector search over context units.

Backends:

- `hashed` (default): deterministic feature-hash vectors (local-first baseline)
- `embedding`: external embeddings (opt-in; uses cached vectors for reproducibility)
- `hybrid`: deterministic combination of `hashed` + `embedding` scores

Options:

- `--root <path>`
- `--load-mode <mode>`: `full|index|auto` (default: `auto`)
- `--limit <n>` (default: `10`)
- `--dims <n>` hashed dimensions (default: `512`)
- `--backend <backend>`: `hashed|embedding|hybrid` (default: `hashed`)
- `--embed-provider <id>`: `openai|ollama|mock` (required for `embedding|hybrid`)
- `--embed-model <name>` embedding model name override (provider-specific)
- `--profile <name>` named retrieval profile for semsearch settings
- `--profile-file <path>` profile document path (default: `docs/eval/profiles/retrieval-profiles.yml`)
- `--include-deprecated`
- `--diagnostics` include query token count, dims, and raw ranking scores
- `--no-cache` disable persistent cache lookup for this run
- `--cache-policy <read-write|read-only>` (default: `CAD_CACHE_POLICY` or `read-write`)
- `--json`

Embedding cache notes:

- Warm external embedding vectors with `cad ctx embed warm --provider ... --model ...`.
- Caches are stored under `.cad/cache/embeddings/<fingerprint>/<provider>/<model>.json`.
- With `CAD_CACHE_POLICY=read-only`, embedding/hybrid semsearch requires the cache to exist (otherwise it errors).

### `cad ctx embed`

Opt-in embedding cache workflows for `cad ctx semsearch --backend embedding|hybrid`.

Subcommands:

- `cad ctx embed warm` - precompute and write embedding vectors to `.cad/cache/embeddings/**` (respects `CAD_CACHE_POLICY`)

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

### `cad ctx review`

Lifecycle review workflow for due/overdue context maintenance.

Subcommands:

- `cad ctx review due`
  - options: `--root <path>`, `--today <date>`, `--limit <n>`, `--include-deprecated`, `--json`
- `cad ctx review mark <id...>`
  - options: `--root <path>`, `--today <date>`, `--state <confirmed|needs_confirmation>`, `--review-interval-days <n>`, `--dry-run`, `--no-index`, `--json`
  - behavior: all IDs are preflight-validated before any write; writes are atomic via store update
- `cad ctx review stats`
  - options: `--root <path>`, `--today <date>`, `--include-deprecated`, `--json`
  - output buckets: `overdue`, `due_soon`, `ok` with scope/type breakdowns

### `cad ctx index`

Regenerate `Context/index.md` from stored units.

Options:

- `--root <path>`
- `--mode <mode>`: `markdown|json|both` (default: `markdown`)

### `cad ctx cache`

Manage persistent retrieval/search caches for Context commands.

Subcommands:

- `warm` - options: `--root <path>`, `--include-deprecated`, `--index`, `--embeddings`, `--dims <n>`, `--json`
- `status` - options: `--root <path>`, `--include-deprecated`, `--dims <n>`, `--json`
- `clear` - options: `--root <path>`, `--json`
- `gc` - options: `--root <path>`, `--keep-days <n>`, `--json`

### `cad ctx package [task]`

Build a minimal, budgeted context package for a task/goal (used for prompt injection or agent runtime loading).

Options:

- `--task <text>` override positional task
- `--goal <id...>` goal IDs to anchor retrieval (default: active goals)
- `--goal-file <path>` goals registry file path
- `--component <id...>` component IDs to anchor retrieval
- `--layer <n>` retrieval depth 1-4 (default: `3`)
- `--budget <chars>` character budget, applied to YAML size (default: `6000`)
- `--budget-tokens <n>` token budget, takes precedence over `--budget`
- `--max-units <n>` (default: `20`)
- `--profile <name>` named retrieval profile for package settings
- `--profile-file <path>` profile document path (default: `docs/eval/profiles/retrieval-profiles.yml`)
- `--w-core-type <n>` score weight for core type matches (default: `90`)
- `--w-core-applies <n>` score weight for broad `applies_to` matches (default: `50`)
- `--w-goal <n>` score weight for goal-linked context matches (default: `95`)
- `--w-component <n>` score weight for component-linked matches (default: `70`)
- `--w-task-token <n>` score weight per matched task token (default: `30`)
- `--w-related <n>` score weight for related-context expansion (default: `30`)
- `--strategy <name>` retrieval strategy: `legacy|hybrid-v2|adaptive-v1|adaptive-v2` (default: `hybrid-v2`)
- `--hybrid-lexical-rarity <n>` override hybrid lexical rarity boost
- `--hybrid-related-proximity <n>` override hybrid related-proximity boost
- `--include-deprecated`
- `--diagnostics` include normalized score breakdowns and exclusion reasons (`deprecated|budget|max_units|not_matched`)
- `--explain` include explain payload with normalized score contributions and exclusion reasons
- `--format <fmt>`: `summary|ids|yaml` (default: `summary`)
- `--root <path>`
- `--load-mode <mode>`: `full|index|auto` (default: `auto`)
- `--no-cache` disable persistent cache lookup for this run
- `--cache-policy <read-write|read-only>` (default: `CAD_CACHE_POLICY` or `read-write`)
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
  - options: `--accepted <id...>`, `--rejected <id...>`, `--profile <name>`, `--strategy <legacy|hybrid-v2|adaptive-v1|adaptive-v2>`, `--top-k <n>`, `--notes <text>`, `--file <path>`, `--json`
- `cad ctx feedback summary`
  - options: `--file <path>`, `--json`

### `cad ctx score`

Compute deterministic per-unit context value scores from:

- retrieval feedback acceptance frequency,
- active-goal context linkage,
- review-overdue penalty.

Options:

- `--root <path>`
- `--today <date>` (YYYY-MM-DD)
- `--goal-file <path>`
- `--feedback-file <path>`
- `--limit <n>` (default: `20`)
- `--json`

### `cad ctx portfolio`

Build a maintenance/value portfolio report.

Includes:

- top value units,
- low value / high-maintenance candidates,
- duplicate clusters,
- review backlog by scope/type.

Options:

- `--root <path>`
- `--today <date>` (YYYY-MM-DD)
- `--goal-file <path>`
- `--feedback-file <path>`
- `--top <n>` (default: `10`)
- `--json`

### `cad ctx doctor`

Run context quality guardrails and report findings for:

- sparse / low-signal units,
- weak `related` link coverage,
- stale repository evidence references,
- overlong statements,
- overdue review metadata,
- possible duplicates.

Options:

- `--root <path>`
- `--today <date>` (YYYY-MM-DD)
- `--max-findings <n>`
- `--format <fmt>`: `text|json|markdown` (default: `text`)
- `--out <file>`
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
- `--no-cache` disable persistent cache lookup for this run
- `--cache-policy <read-write|read-only>` (default: `CAD_CACHE_POLICY` or `read-write`)
- `--json`
- `--out <file>` write full JSON report

Output includes `precision@k`, `recall@k`, and `MRR@k` (macro-averaged and per-case).
Extended report fields include `per_tag_macro`, `zero_hit_case_ids`, and `hardest_cases`.

### `cad ctx tune`

Tune retrieval profiles against one or more evaluation suites using deterministic ranking.

Options:

- `--suite <path...>` (required) path(s) to suite YAML
- `--out <file>` (required) write JSON tuning report
- `--mode <mode>`: `package|semsearch|both` (default: `both`)
- `--objective <objective>`: `macro|worst_suite_recall` (default: `worst_suite_recall` when tuning multiple suites; otherwise `macro`)
- `--top-k <n>` (default: `10`)
- `--profile-file <path>` optional candidate profile document
- `--feedback-file <path>` optional retrieval feedback JSONL file
- `--goal-file <path>` optional goals registry override
- `--root <path>` context store root (default: `./Context`)
- `--json`

Output includes:

- ranked candidate metrics,
- per-suite scorecards,
- `worst_suite_recall` fields when using the worst-suite objective.

## `cad goal`

Goals live in `agent-cognition-research/registries/goals_registry.md` inside a YAML code fence under `## Current Goals`.

Subcommands:

- `list` - options: `--file <path>`, `--json`
- `get <id>` - options: `--file <path>`, `--json`
- `validate` - options: `--file <path>`
- `doctor` - options: `--file <path>`, `--root <path>`, `--include-deprecated-context`, `--out <file>`, `--json`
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

Defaults are resolved relative to the project root and the `.cad/` runtime directory.

Options:

- `--json`
- `--today <date>` override today (YYYY-MM-DD) for staleness metrics
- `--overdue <n>` max overdue context units to list (text output; default `10`)
- `--sessions-dir <path>` task session directory (default `.cad/task-sessions`)
- `--analytics-file <path>` productivity events JSONL path (default `.cad/analytics/events.jsonl`)
- `--feedback-file <path>` retrieval feedback JSONL path (default `.cad/feedback/events.jsonl`)
- `--agent-cost` include local agent run cost summaries from `.cad/runs`
- `--include-deprecated-context` include deprecated context units in overdue-review calculation
- `--load-mode <mode>`: `full|index|auto` (default: `auto`)
- `--no-cache` disable persistent cache lookup for this run

JSON output now includes additive adoption sections:

- `cache.store_snapshot_cache_hit`: store snapshot cache reuse status
- `cache.context_index_cache_hit`: compiled context index cache reuse status
- `cache.derived_recompute_rate`: fallback recompute ratio for cache-eligible reads
- `task_sessions`: total/by-status counts, completion rate, and last completed date
- `productivity`: event counts by type and last recorded event timestamp
- `agent_cost`: local run counts, token totals, cost totals, and a value scoreboard when `--agent-cost` is enabled

## `cad optimize`

### `cad optimize report`

Read the token-waste and optimization report for a local agent run.

Options:

- `--id <runId>` local run id (defaults to the latest local run)
- `--json`

## `cad perf`

### `cad perf bench`

Run local warm-read benchmark for core workflows (`ctx list`, `ctx package`, `ctx semsearch`, `metrics`, `check`).

Options:

- `--iterations <n>` measured iterations per operation (default: `20`)
- `--warmup <n>` warmup iterations per operation (default: `5`)
- `--load-mode <mode>`: `full|index|auto` (default: `auto`)
- `--cache-policy <read-write|read-only>` (default: `CAD_CACHE_POLICY` or `read-write`)
- `--assert-p95 <ms>` fail if any operation `p95` exceeds threshold
- `--measure-incremental-refresh` include `store_snapshot_incremental_refresh`
- `--measure-git-dirty-transition` include `store_snapshot_dirty_transition` (skips if git unavailable or repo not clean at start)
- `--json`
- `--out <file>` write full JSON report

JSON output includes cache telemetry (`cache.*`) and effective `load_mode`.

## `cad bundle`

Portable sharing for multi-agent handoff.

### `cad bundle export`

Options:

- `--out <file>` (default `cad-bundle.json`)

Exported bundles include: context units, goals, invariants, decisions, components, and iterations.

### `cad bundle diff`

Diff a bundle against local stores and output a structured conflict report.

Options:

- `--from <file>` (required)
- `--out <file>` write conflict report JSON to a file
- `--json` print conflict report JSON to stdout

### `cad bundle import`

Options:

- `--from <file>` (required)
- `--dry-run` print changes without writing
- `--conflicts-out <file>` write conflict report JSON to a file (even when failing)
- `--conflict-strategy <strategy>` one of: `fail|keep-local|keep-incoming` (default `fail`)
- `--no-index` do not regenerate `Context/index.md` or `Iterations/index.md`

## `cad ops`

Maintainer operations for release/CI evidence workflows.

### `cad ops evidence verify`

Verify evidence manifest schema and artifact references.

Options:

- `--manifest <path>` (required)
- `--no-artifact-check` skip on-disk artifact existence checks
- `--json`

## Troubleshooting

### "Not found" IDs

- ensure the store files are present and parseable,
- run `cad check` to surface schema/index failures.

### Registry parsing failures

These stores parse YAML from specific code fences (by heading). If you change the headings or fence languages, parsing will fail.
See `docs/SCHEMA_REFERENCE.md` for exact file/heading requirements.

## Generated CLI Help Snapshots

<!-- BEGIN GENERATED:cli-help-snapshots -->

This section is generated directly from current CLI help output.

### Global CLI Help

Command: `cad --help`

```text
Usage: cad [options] [command]

Context-Aware Development CLI (ContextOS)

Options:
  -V, --version            output the version number
  --project-root <path>    Project root override (default: CAD_PROJECT_ROOT env
                           var, then .cad/project.json discovery)
  --cache-policy <policy>  Cache policy: read-write|read-only (default:
                           CAD_CACHE_POLICY or read-write)
  -h, --help               display help for command

Commands:
  ctx                      Manage context units in Context/
  goal                     Manage the goals registry
  decision|dec             Manage decision history
  inv                      Invariant Guardian (validation + checks)
  comp|component           Manage component registry
  iter|iteration           Iteration memory (records + index)
  metrics|stats [options]  Analytics / observability (local metrics)
  bundle|share             Multi-agent sharing: export/import/diff CAD bundles
                           (JSON)
  perf                     Performance tools for local benchmarking
  graph                    [experimental] Typed cognition graph tools
  plan                     [experimental] Deterministic task planning tools
  task                     Task-session workflow automation for productivity
  leases                   Runtime coordination leases
  init [options]           Bootstrap ContextOS scaffolding for a repository
  ops                      Maintainer operations and evidence tooling
  support                  Support artifact export (local-only)
  gate [options]           Run repository governance checks for CI (invariants +
                           optional docs drift)
  cloud                    ContextOS Cloud sync + metrics (optional)
  agent                    Agent run workflows (local-first, Cloud optional)
  runs                     Agent runs (Cloud v3)
  usage                    Cloud usage analytics and metering (v2)
  billing                  Cloud billing and subscription (v2)
  plugins                  Plugin registry + local install/runtime
  admin                    Cloud admin and control-plane snapshots (v2)
  cost                     Cost, usage, and unit-economics snapshots
  optimize                 Analyze local runs and imported sessions for token
                           waste and optimization opportunities
  workflow                 [experimental] Local-first workflow schedules and
                           recurring autonomous runs
  local                    Local-first stack bootstrap (Cloud dev + worker)
  runner                   [experimental] Local runner daemon for Cloud agent
                           runs (v3)
  daemon                   [experimental] Manage the ContextOS local daemon
                           (real-time IDE backend)
  doctor [options]         Validate prerequisites, key files, and localhost
                           readiness
  demo                     Seed disposable sample data for localhost demos
  ingest [options]         Import external agent-session telemetry into
                           .cad/telemetry/
  ui [options]             Launch a terminal dashboard for budgets, retrieval,
                           queue triage, and local stack health
  check [options]          Shortcut for `cad inv check`
  help [command]           display help for command
```

### Help: ctx

Command: `cad ctx --help`

```text
Usage: cad ctx [options] [command]

Manage context units in Context/

Options:
  -h, --help                   display help for command

Commands:
  list [options]               List all context units
  get [options] <id>           Get a context unit by id
  validate [options]           Validate all context units against the schema
  add [options]                Add a new context unit from a YAML file
  update [options] <id>        Replace an existing context unit from a YAML file
  deprecate [options] <id>     Mark a context unit as deprecated
  search [options] <query>     Search context units (contains or bm25)
  semsearch [options] <query>  Search context units (hashed / embedding /
                               hybrid)
  review                       Review cadence workflows for context units
  score [options]              Compute deterministic per-unit context value
                               scores
  portfolio [options]          Summarize context portfolio value and maintenance
                               priorities
  index [options]              Regenerate Context/index.md from stored context
                               units
  cache                        Manage persistent retrieval/search caches for
                               Context commands
  embed                        Optional embedding cache workflows
  package [options] [task]     Build a minimal, budgeted context package for a
                               task/goal
  suggest [options]            Generate proactive context suggestions from
                               change signals
  feedback                     Capture retrieval feedback for adaptive profile
                               tuning
  doctor [options]             Run context quality guardrails and surface
                               actionable findings
  eval [options]               Evaluate retrieval quality against a YAML suite
  tune [options]               Tune retrieval profiles against one or more YAML
                               suites (deterministic)
  help [command]               display help for command
```

### Help: ctx semsearch

Command: `cad ctx semsearch --help`

```text
Usage: cad ctx semsearch [options] <query>

Search context units (hashed / embedding / hybrid)

Arguments:
  query                    Search query

Options:
  --root <path>            Context store root (default: ./Context)
  --load-mode <mode>       Context load mode: full|index|auto (default: "auto")
  --limit <n>              Maximum results (default: "10")
  --dims <n>               Embedding dimensions (hashed) (default: "512")
  --backend <backend>      Semsearch backend: hashed|embedding|hybrid (default:
                           "hashed")
  --embed-provider <id>    Embedding provider: openai|ollama|mock
  --embed-model <name>     Embedding model name (provider-specific)
  --profile <name>         Named retrieval profile for semsearch
  --profile-file <path>    Retrieval profile file path (default:
                           docs/eval/profiles/retrieval-profiles.yml)
  --include-deprecated     Include deprecated context units
  --diagnostics            Include semantic search diagnostics
  --materialize            Materialize full context units for index-mode results
                           (default: rank-only index metadata)
  --no-cache               Disable persistent cache lookup for this run
  --cache-policy <policy>  Cache policy: read-write|read-only (default:
                           CAD_CACHE_POLICY or read-write)
  --json                   Output as JSON
  -h, --help               display help for command
```

### Help: ctx embed

Command: `cad ctx embed --help`

```text
Usage: cad ctx embed [options] [command]

Optional embedding cache workflows

Options:
  -h, --help      display help for command

Commands:
  warm [options]  Warm embedding cache for context units (opt-in)
  help [command]  display help for command
```

### Help: ctx embed warm

Command: `cad ctx embed warm --help`

```text
Usage: cad ctx embed warm [options]

Warm embedding cache for context units (opt-in)

Options:
  --root <path>            Context store root (default: ./Context)
  --provider <id>          Embedding provider: openai|ollama|mock (default:
                           "openai")
  --model <name>           Embedding model name (provider-specific)
  --cache-policy <policy>  Cache policy: read-write|read-only (default:
                           CAD_CACHE_POLICY or read-write)
  --json                   Output as JSON
  -h, --help               display help for command
```

### Help: ctx package

Command: `cad ctx package --help`

```text
Usage: cad ctx package [options] [task]

Build a minimal, budgeted context package for a task/goal

Arguments:
  task                            Task description (optional)

Options:
  --task <text>                   Task description (overrides positional
                                  argument)
  --goal <id...>                  Goal ids to anchor retrieval (default: active
                                  goals) (default: [])
  --goal-file <path>              Goals registry path (default:
                                  agent-cognition-research/registries/goals_registry.md)
  --component <id...>             Component ids to anchor retrieval (default:
                                  [])
  --layer <n>                     Retrieval depth (1-4) (default: "3")
  --budget <chars>                Character budget (applies to YAML size)
                                  (default: "6000")
  --budget-tokens <n>             Token budget (takes precedence over --budget)
  --max-units <n>                 Maximum units to include (default: "20")
  --profile <name>                Named retrieval profile for context packaging
  --profile-file <path>           Retrieval profile file path (default:
                                  docs/eval/profiles/retrieval-profiles.yml)
  --w-core-type <n>               Score weight for core type matches
  --w-core-applies <n>            Score weight for broad applies_to matches
  --w-goal <n>                    Score weight for goal-linked context matches
  --w-component <n>               Score weight for component-linked matches
  --w-task-token <n>              Score weight per matched task token
  --w-related <n>                 Score weight for related-context expansion
  --strategy <name>               Retrieval strategy:
                                  legacy|hybrid-v2|adaptive-v1|adaptive-v2
                                  (default: "hybrid-v2")
  --feedback-file <path>          Feedback JSONL path for adaptive-v2 priors
                                  (default: .cad/feedback/events.jsonl)
  --feedback-min-events <n>       Minimum feedback events required for
                                  adaptive-v2 before fallback to hybrid-v2
                                  (default: "10")
  --hybrid-lexical-rarity <n>     Hybrid-v2 lexical rarity boost
  --hybrid-related-proximity <n>  Hybrid-v2 related proximity boost
  --include-deprecated            Include deprecated context units
  --diagnostics                   Include retrieval diagnostics (score breakdown
                                  and exclusions)
  --explain                       Include explain payload with normalized score
                                  contributions and exclusion reasons
  --format <fmt>                  Output format: summary|ids|yaml (default:
                                  "summary")
  --root <path>                   Context store root (default: ./Context)
  --load-mode <mode>              Context load mode: full|index|auto (default:
                                  "auto")
  --no-cache                      Disable persistent cache lookup for this run
  --cache-policy <policy>         Cache policy: read-write|read-only (default:
                                  CAD_CACHE_POLICY or read-write)
  --json                          Output as JSON
  -h, --help                      display help for command
```

### Help: ctx suggest

Command: `cad ctx suggest --help`

```text
Usage: cad ctx suggest [options] [command]

Generate proactive context suggestions from change signals

Options:
  --from-diff             Use git diff (staged + unstaged) instead of status
  --since <ref>           Use git diff from ref..HEAD
  --component <id...>     Restrict to component ids (default: [])
  --dir <path>            Suggestion store dir (default: .cad/suggestions)
  --json                  Output as JSON
  -h, --help              display help for command

Commands:
  list [options]          List stored context suggestions
  apply [options] <id>    Apply a stored context suggestion and create a context
                          unit
  dismiss [options] <id>  Dismiss a stored context suggestion
```

### Help: ctx feedback

Command: `cad ctx feedback --help`

```text
Usage: cad ctx feedback [options] [command]

Capture retrieval feedback for adaptive profile tuning

Options:
  -h, --help         display help for command

Commands:
  add [options]      Record retrieval feedback event (accepted/rejected context
                     ids)
  summary [options]  Summarize stored retrieval feedback events
  eval [options]     Evaluate feedback calibration metrics (AUC-style outrank +
                     Brier score)
  help [command]     display help for command
```

### Help: ctx doctor

Command: `cad ctx doctor --help`

```text
Usage: cad ctx doctor [options]

Run context quality guardrails and surface actionable findings

Options:
  --root <path>       Context store root (default: ./Context)
  --today <date>      Today date override (YYYY-MM-DD)
  --max-findings <n>  Limit number of findings emitted
  --format <fmt>      Output format: text|json|markdown (default: "text")
  --out <file>        Write report output to file
  --json              Output as JSON
  -h, --help          display help for command
```

### Help: ctx eval

Command: `cad ctx eval --help`

```text
Usage: cad ctx eval [options]

Evaluate retrieval quality against a YAML suite

Options:
  --suite <path>              Path to retrieval evaluation suite YAML
  --mode <mode>               Evaluation mode: package|semsearch|both (default:
                              "both")
  --top-k <n>                 Top-k cutoff for precision/recall/MRR (default:
                              "10")
  --package-profile <name>    Named retrieval profile for package evaluation
  --semsearch-profile <name>  Named retrieval profile for semsearch evaluation
  --profile-file <path>       Retrieval profile file path (default:
                              docs/eval/profiles/retrieval-profiles.yml)
  --goal-file <path>          Goals registry path
  --root <path>               Context store root (default: ./Context)
  --feedback-file <path>      Feedback JSONL path for adaptive-v2 priors
  --feedback-min-events <n>   Minimum feedback events required for adaptive-v2
                              before fallback to hybrid-v2 (default: "10")
  --acceptance-weight <n>     Adaptive-v2 acceptance prior weight override
  --no-cache                  Disable persistent cache lookup for this run
  --cache-policy <policy>     Cache policy: read-write|read-only (default:
                              CAD_CACHE_POLICY or read-write)
  --json                      Output as JSON
  --out <file>                Write JSON report to file
  -h, --help                  display help for command
```

### Help: ctx tune

Command: `cad ctx tune --help`

```text
Usage: cad ctx tune [options]

Tune retrieval profiles against one or more YAML suites (deterministic)

Options:
  --suite <path...>        Path(s) to retrieval evaluation suite YAML
  --out <file>             Write JSON tuning report to file
  --mode <mode>            Tuning mode: package|semsearch|both (default: "both")
  --objective <objective>  Tuning objective: macro|worst_suite_recall (default:
                           worst_suite_recall for multi-suite)
  --top-k <n>              Top-k cutoff for precision/recall/MRR (default: "10")
  --profile-file <path>    Optional retrieval profile file to use as candidate
                           set
  --feedback-file <path>   Optional retrieval feedback JSONL file
  --goal-file <path>       Goals registry path
  --root <path>            Context store root (default: ./Context)
  --json                   Also print JSON report to stdout
  -h, --help               display help for command
```

### Help: goal

Command: `cad goal --help`

```text
Usage: cad goal [options] [command]

Manage the goals registry

Options:
  -h, --help             display help for command

Commands:
  list [options]         List goals
  get [options] <id>     Get a goal by id
  validate [options]     Validate goals registry (schema + hierarchy checks)
  doctor [options]       Report goal↔context drift signals (missing links,
                         broken links, overdue reviews)
  add [options]          Add a new goal from a YAML file
  update [options] <id>  Replace an existing goal from a YAML file
  help [command]         display help for command
```

### Help: dec

Command: `cad dec --help`

```text
Usage: cad decision|dec [options] [command]

Manage decision history

Options:
  -h, --help          display help for command

Commands:
  list [options]      List decisions
  get [options] <id>  Get a decision by id
  validate [options]  Validate decision history schema + uniqueness
  add [options]       Append a decision to the decision history from a YAML file
  help [command]      display help for command
```

### Help: inv

Command: `cad inv --help`

```text
Usage: cad inv [options] [command]

Invariant Guardian (validation + checks)

Options:
  -h, --help          display help for command

Commands:
  list [options]      List invariants
  get [options] <id>  Get an invariant by id
  validate [options]  Validate invariants registry schema + uniqueness
  check [options]     Run automated invariant-related checks (local)
  help [command]      display help for command
```

### Help: comp

Command: `cad comp --help`

```text
Usage: cad comp|component [options] [command]

Manage component registry

Options:
  -h, --help                display help for command

Commands:
  list [options]            List components
  get [options] <id>        Get a component by id
  search [options] <query>  Search components (simple full-text)
  validate [options]        Validate component registry schema + dependency
                            consistency
  audit [options]           Audit component registry coverage against repo
                            modules (INV-003)
  graph [options]           Render component dependency graph
  add [options]             Add a component from a YAML file
  update [options] <id>     Replace an existing component from a YAML file
  help [command]            display help for command
```

### Help: iter

Command: `cad iter --help`

```text
Usage: cad iter|iteration [options] [command]

Iteration memory (records + index)

Options:
  -h, --help          display help for command

Commands:
  list [options]      List iterations
  get [options] <id>  Get an iteration record by id
  validate [options]  Validate iteration records (schema + single in_progress)
  index [options]     Regenerate Iterations/index.md
  start [options]     Start a new iteration record (auto-captures git snapshot)
  end [options] <id>  Complete an iteration record (auto-captures git snapshot)
  add [options]       Add an iteration record from a YAML file
  help [command]      display help for command
```

### Help: graph

Command: `cad graph --help`

```text
Usage: cad graph [options] [command]

[experimental] Typed cognition graph tools

Options:
  -h, --help                display help for command

Commands:
  build [options]           Build typed cognition graph from stores
  stats [options]           Compute cognition graph metrics
  neighbors [options] <id>  Query graph neighbors around a node
  cache                     Manage store-only cognition graph cache
  help [command]            display help for command
```

### Help: plan

Command: `cad plan --help`

```text
Usage: cad plan [options] [command]

[experimental] Deterministic task planning tools

Options:
  -h, --help      display help for command

Commands:
  task [options]  Generate a deterministic HTN task plan
  help [command]  display help for command
```

### Help: metrics

Command: `cad metrics --help`

```text
Usage: cad metrics|stats [options]

Analytics / observability (local metrics)

Options:
  --json                          Output as JSON
  --today <date>                  Override today (YYYY-MM-DD) for staleness
                                  metrics
  --overdue <n>                   Max overdue context units to list (text
                                  output) (default: "10")
  --snapshot <dir>                Write a deterministic anonymized adoption
                                  snapshot JSON artifact to this directory
  --snapshot-file <file>          Write a deterministic anonymized adoption
                                  snapshot JSON artifact to this file path
  --product-snapshot <dir>        Write a deterministic product metrics snapshot
                                  JSON artifact to this directory
  --product-snapshot-file <file>  Write a deterministic product metrics snapshot
                                  JSON artifact to this file path
  --sessions-dir <path>           Task session directory (default:
                                  .cad/task-sessions)
  --analytics-file <path>         Productivity events JSONL file (default:
                                  .cad/analytics/events.jsonl)
  --feedback-file <path>          Retrieval feedback JSONL file (default:
                                  .cad/feedback/events.jsonl)
  --agent-cost                    Include local agent run cost summaries from
                                  .cad/runs
  --suggestions-dir <path>        Context suggestion directory (default:
                                  .cad/suggestions)
  --include-deprecated-context    Include deprecated context units in
                                  review-overdue calculation
  --load-mode <mode>              Context load mode: full|index|auto (default:
                                  "auto")
  --no-cache                      Disable persistent cache lookup for this run
  -h, --help                      display help for command
```

### Help: perf

Command: `cad perf --help`

```text
Usage: cad perf [options] [command]

Performance tools for local benchmarking

Options:
  -h, --help       display help for command

Commands:
  bench [options]  Benchmark core local read workflows (warm benchmark mode)
  help [command]   display help for command
```

### Help: bundle

Command: `cad bundle --help`

```text
Usage: cad bundle|share [options] [command]

Multi-agent sharing: export/import/diff CAD bundles (JSON)

Options:
  -h, --help        display help for command

Commands:
  export [options]  Export local registries to a portable JSON bundle
  diff [options]    Diff a bundle against local stores and output structured
                    conflicts
  import [options]  Import a JSON bundle with deterministic conflict handling
  help [command]    display help for command
```

### Help: bundle export

Command: `cad bundle export --help`

```text
Usage: cad bundle export [options]

Export local registries to a portable JSON bundle

Options:
  --out <file>           Output file path (default: "cad-bundle.json")
  --include-runtime      Include runtime logs/sessions in bundle runtime section
                         (schema v2)
  --include-suggestions  Include suggestions in runtime section (requires
                         --include-runtime)
  -h, --help             display help for command
```

### Help: bundle diff

Command: `cad bundle diff --help`

```text
Usage: cad bundle diff [options]

Diff a bundle against local stores and output structured conflicts

Options:
  --from <file>  Input bundle path
  --out <file>   Write structured conflict report to file
  --json         Print structured conflict report as JSON
  -h, --help     display help for command
```

### Help: bundle import

Command: `cad bundle import --help`

```text
Usage: cad bundle import [options]

Import a JSON bundle with deterministic conflict handling

Options:
  --from <file>                   Input bundle path
  --dry-run                       Print what would change without writing
  --conflicts-out <file>          Write structured conflict report to file
  --conflict-strategy <strategy>  Conflict strategy:
                                  fail|keep-local|keep-incoming (default:
                                  "fail")
  --on-conflict <policy>          Alias for --conflict-strategy:
                                  error|keep-local|keep-incoming
  --merge-runtime                 Merge bundle.runtime logs/sessions into local
                                  .cad runtime stores using deterministic merge
                                  semantics
  --no-index                      Do not regenerate Context/index.md or
                                  Iterations/index.md
  -h, --help                      display help for command
```

### Help: task

Command: `cad task --help`

```text
Usage: cad task [options] [command]

Task-session workflow automation for productivity

Options:
  -h, --help                 display help for command

Commands:
  start [options]            Start a task session with package, invariant
                             summary, and iteration capture
  checkpoint [options] [id]  Checkpoint a task session and capture proactive
                             context suggestions
  close [options] [id]       Close a task session and finalize the linked
                             iteration
  status [options] [id]      Show one task session or list task sessions
  help [command]             display help for command
```

### Help: init

Command: `cad init --help`

```text
Usage: cad init [options]

Bootstrap ContextOS scaffolding for a repository

Options:
  --no-index  Do not generate Context/index.md and Iterations/index.md
  -h, --help  display help for command
```

### Help: gate

Command: `cad gate --help`

```text
Usage: cad gate [options]

Run repository governance checks for CI (invariants + optional docs drift)

Options:
  --docs                    Run docs drift checks via a shell command
  --docs-command <command>  Docs drift check command (default:
                            CAD_GATE_DOCS_COMMAND or "npm run docs:check")
  --json                    Output as JSON
  -h, --help                display help for command
```

### Help: support

Command: `cad support --help`

```text
Usage: cad support [options] [command]

Support artifact export (local-only)

Options:
  -h, --help        display help for command

Commands:
  bundle [options]  Write anonymized support artifacts (snapshot + logs digest +
                    config)
  help [command]    display help for command
```

### Help: support bundle

Command: `cad support bundle --help`

```text
Usage: cad support bundle [options]

Write anonymized support artifacts (snapshot + logs digest + config)

Options:
  --out <dir>                   Output directory (default: .cad/support/latest)
                                (default: ".cad/support/latest")
  --today <date>                Override review date (YYYY-MM-DD) for product
                                metrics
  --sessions-dir <path>         Task session directory (default:
                                .cad/task-sessions)
  --analytics-file <path>       Productivity events JSONL file (default:
                                .cad/analytics/events.jsonl)
  --feedback-file <path>        Retrieval feedback JSONL file (default:
                                .cad/feedback/events.jsonl)
  --suggestions-dir <path>      Context suggestion directory (default:
                                .cad/suggestions)
  --include-deprecated-context  Include deprecated context units in product
                                metric quality calculations
  --json                        Output as JSON
  -h, --help                    display help for command
```

### Help: ops

Command: `cad ops --help`

```text
Usage: cad ops [options] [command]

Maintainer operations and evidence tooling

Options:
  -h, --help      display help for command

Commands:
  evidence        Evidence manifest workflows
  help [command]  display help for command
```

### Help: ops evidence

Command: `cad ops evidence --help`

```text
Usage: cad ops evidence [options] [command]

Evidence manifest workflows

Options:
  -h, --help        display help for command

Commands:
  verify [options]  Verify evidence manifest schema and artifact references
  help [command]    display help for command
```

### Help: ops evidence verify

Command: `cad ops evidence verify --help`

```text
Usage: cad ops evidence verify [options]

Verify evidence manifest schema and artifact references

Options:
  --manifest <path>    Path to evidence manifest JSON file
  --no-artifact-check  Skip on-disk artifact existence checks
  --json               Output as JSON
  -h, --help           display help for command
```

### Help: cloud

Command: `cad cloud --help`

```text
Usage: cad cloud [options] [command]

ContextOS Cloud sync + metrics (optional)

Options:
  -h, --help       display help for command

Commands:
  status           Show Cloud configuration for this repo
  login [options]  Set Cloud URL + API key in .cad/cloud.json (gitignored)
  link [options]   Link this repo to a Cloud project id
  project          Manage Cloud projects
  push [options]   Export a bundle and upload it to Cloud
  pull [options]   Download latest Cloud bundle and import into local stores
  metrics          Cloud metrics ingestion
  help [command]   display help for command
```

### Help: cloud project

Command: `cad cloud project --help`

```text
Usage: cad cloud project [options] [command]

Manage Cloud projects

Options:
  -h, --help        display help for command

Commands:
  list              List projects visible to the API key
  create [options]  Create a Cloud project
  help [command]    display help for command
```

### Help: cloud metrics

Command: `cad cloud metrics --help`

```text
Usage: cad cloud metrics [options] [command]

Cloud metrics ingestion

Options:
  -h, --help      display help for command

Commands:
  push            Compute product metrics snapshot and upload to Cloud
  help [command]  display help for command
```

### Help: agent

Command: `cad agent --help`

```text
Usage: cad agent [options] [command]

Agent run workflows (local-first, Cloud optional)

Options:
  -h, --help      display help for command

Commands:
  list [options]  List autonomous agent runs
  run [options]   Unified autonomous agent run (auto-selects local or cloud
                  execution)
  get [options]   Get agent run details
  local           Local autonomous runs (writes artifacts to .cad/runs)
  help [command]  display help for command
```

### Help: agent local

Command: `cad agent local --help`

```text
Usage: cad agent local [options] [command]

Local autonomous runs (writes artifacts to .cad/runs)

Options:
  -h, --help          display help for command

Commands:
  profile [options]   Forecast token usage, cost, and optimization guidance
                      before running
  run [options]       Execute a local agent run against the current repository
  list [options]      List local agent runs
  get [options]       Get a local run summary
  status [options]    Refresh lifecycle state and show one run or the recent
                      queue
  cancel [options]    Cancel a local run by writing a cancel token (best-effort)
  retry [options]     Create a fresh run using the prior run configuration
  artifact [options]  Read a local run artifact from .cad/runs/<runId>
  diff [options]      Print patch.diff for a local run
  apply [options]     Apply patch.diff from a local run to the project root
  eval [options]      Run a deterministic local agent eval suite (mock provider)
  replay [options]    Replay validations for a local run without re-calling the
                      LLM
  help [command]      display help for command
```

### Help: agent local profile

Command: `cad agent local profile --help`

```text
Usage: cad agent local profile [options]

Forecast token usage, cost, and optimization guidance before running

Options:
  --requirement <text>            High-level requirement
  --validation-profile <profile>  Validation profile: fast|standard|strict
                                  (default: "fast")
  --provider <name>               LLM provider:
                                  openai|anthropic|gemini|ollama|mock
  --model <name>                  Model name override
  --model-preference <pref>       Model routing preference:
                                  balanced|quality|cost
  --budget-tokens <n>             Hard token budget
  --budget-usd <n>                Hard USD budget
  --max-context-units <n>         Cap context package size
  --cost-profile <name>           Apply a named cost policy profile
                                  (safe|balanced|lean)
  --json                          Output as JSON
  -h, --help                      display help for command
```

### Help: agent local run

Command: `cad agent local run --help`

```text
Usage: cad agent local run [options]

Execute a local agent run against the current repository

Options:
  --requirement <text>            High-level requirement
  --mode <mode>                   Workspace mode: staged|inplace (default:
                                  "staged")
  --validation-profile <profile>  Validation profile: fast|standard|strict
                                  (default: "fast")
  --apply                         Apply patch.diff to the project root (requires
                                  clean git status) (default: false)
  --yes                           Skip apply confirmation prompt (only
                                  meaningful with --apply) (default: false)
  --keep-worktree                 Keep staged git worktree for debugging
                                  (default: false)
  --no-validate                   Skip validation commands in the workspace
  --validation <cmd...>           Validation commands override (replaces
                                  defaults). Example: --validation "npm test"
                                  (default: [])
  --budget-tokens <n>             Hard token budget
  --budget-usd <n>                Hard USD budget
  --max-context-units <n>         Cap context package size
  --cost-profile <name>           Apply a named cost policy profile
                                  (safe|balanced|lean)
  --timeout-seconds <n>           Stop the run if it exceeds the timeout
  --emit-trace                    Include the run trace in JSON output (default:
                                  false)
  --no-analytics                  Disable local task session/productivity
                                  telemetry
  --provider <name>               LLM provider:
                                  openai|anthropic|gemini|ollama|mock
  --model <name>                  Model name override
  --model-preference <pref>       Model routing preference:
                                  balanced|quality|cost
  --json                          Output as JSON
  -h, --help                      display help for command
```

### Help: agent local artifact

Command: `cad agent local artifact --help`

```text
Usage: cad agent local artifact [options]

Read a local run artifact from .cad/runs/<runId>

Options:
  --id <runId>   Local run id
  --kind <kind>  Artifact kind:
                 patch.diff|evidence.json|run.json|trace.json|budget.json|retrieval.json|cache.json|optimization.json
  --out <path>   Write artifact to a file instead of stdout
  --json         Output as JSON
  -h, --help     display help for command
```

### Help: agent local apply

Command: `cad agent local apply --help`

```text
Usage: cad agent local apply [options]

Apply patch.diff from a local run to the project root

Options:
  --id <runId>   Local run id
  --yes          Skip apply confirmation prompt (default: false)
  --no-validate  Skip validations after applying patch
  --json         Output as JSON
  -h, --help     display help for command
```

### Help: agent local eval

Command: `cad agent local eval --help`

```text
Usage: cad agent local eval [options]

Run a deterministic local agent eval suite (mock provider)

Options:
  --suite <path>  Path to agent eval suite YAML
  --out <path>    Write JSON report to a file
  --json          Output report as JSON
  -h, --help      display help for command
```

### Help: runs

Command: `cad runs --help`

```text
Usage: cad runs [options] [command]

Agent runs (Cloud v3)

Options:
  -h, --help          display help for command

Commands:
  list [options]      List agent runs
  get [options]       Get agent run details
  artifact [options]  Download a run artifact (patch.diff or evidence.json)
  help [command]      display help for command
```

### Help: usage

Command: `cad usage --help`

```text
Usage: cad usage [options] [command]

Cloud usage analytics and metering (v2)

Options:
  -h, --help         display help for command

Commands:
  summary [options]  Show usage summary for a month bucket (YYYY-MM-01)
  events [options]   List metered usage events
  help [command]     display help for command
```

### Help: billing

Command: `cad billing --help`

```text
Usage: cad billing [options] [command]

Cloud billing and subscription (v2)

Options:
  -h, --help              display help for command

Commands:
  subscription [options]  Show active subscription and entitlement snapshot
  usage [options]         Show usage ledger totals for trailing billing window
  help [command]          display help for command
```

### Help: plugins

Command: `cad plugins --help`

```text
Usage: cad plugins [options] [command]

Plugin registry + local install/runtime

Options:
  -h, --help           display help for command

Commands:
  list [options]       List available plugins
  publish [options]    Publish a plugin revision
  install [options]    Download + install a plugin artifact locally (optionally
                       records install in Cloud)
  uninstall [options]  Remove a locally installed marketplace plugin
  info [options]       Show local install status for a plugin
  run [options]        Run a local plugin entrypoint (Node permission sandbox)
  help [command]       display help for command
```

### Help: admin

Command: `cad admin --help`

```text
Usage: cad admin [options] [command]

Cloud admin and control-plane snapshots (v2)

Options:
  -h, --help        display help for command

Commands:
  status [options]  Summarize billing, usage, and recent run health
  help [command]    display help for command
```

### Help: cost

Command: `cad cost --help`

```text
Usage: cad cost [options] [command]

Cost, usage, and unit-economics snapshots

Options:
  -h, --help          display help for command

Commands:
  report [options]    Generate a cost report from usage + billing ledgers
  profiles [options]  List local named cost profiles used by agent local
                      profile/run
  help [command]      display help for command
```

### Help: cost profiles

Command: `cad cost profiles --help`

```text
Usage: cad cost profiles [options]

List local named cost profiles used by agent local profile/run

Options:
  --json      Output as JSON
  -h, --help  display help for command
```

### Help: optimize

Command: `cad optimize --help`

```text
Usage: cad optimize [options] [command]

Analyze local runs and imported sessions for token waste and optimization
opportunities

Options:
  -h, --help         display help for command

Commands:
  report [options]   Read the optimization report for a local agent run
  compare [options]  Compare two local runs or imported sessions
  queue              Manage persisted token optimization recommendations
  help [command]     display help for command
```

### Help: optimize report

Command: `cad optimize report --help`

```text
Usage: cad optimize report [options]

Read the optimization report for a local agent run

Options:
  --id <runId>  Local run id (defaults to the latest local run)
  --json        Output as JSON
  -h, --help    display help for command
```

### Help: optimize compare

Command: `cad optimize compare --help`

```text
Usage: cad optimize compare [options]

Compare two local runs or imported sessions

Options:
  --before <id>  Baseline run/session id
  --after <id>   Candidate run/session id
  --json         Output as JSON
  -h, --help     display help for command
```

### Help: optimize queue

Command: `cad optimize queue --help`

```text
Usage: cad optimize queue [options] [command]

Manage persisted token optimization recommendations

Options:
  -h, --help         display help for command

Commands:
  list [options]     List saved recommendations from local runs and imported
                     sessions
  accept [options]   Mark a recommendation as accepted
  dismiss [options]  Dismiss a recommendation from the active queue
  help [command]     display help for command
```

### Help: optimize queue list

Command: `cad optimize queue list --help`

```text
Usage: cad optimize queue list [options]

List saved recommendations from local runs and imported sessions

Options:
  --status <status>  Filter by status: open|accepted|dismissed
  --json             Output as JSON
  -h, --help         display help for command
```

### Help: optimize queue accept

Command: `cad optimize queue accept --help`

```text
Usage: cad optimize queue accept [options]

Mark a recommendation as accepted

Options:
  --id <id>   Recommendation id
  --json      Output as JSON
  -h, --help  display help for command
```

### Help: optimize queue dismiss

Command: `cad optimize queue dismiss --help`

```text
Usage: cad optimize queue dismiss [options]

Dismiss a recommendation from the active queue

Options:
  --id <id>   Recommendation id
  --json      Output as JSON
  -h, --help  display help for command
```

### Help: workflow

Command: `cad workflow --help`

```text
Usage: cad workflow [options] [command]

[experimental] Local-first workflow schedules and recurring autonomous runs

Options:
  -h, --help          display help for command

Commands:
  schedule [options]  Create a recurring workflow schedule
  list [options]      List configured workflow schedules
  disable [options]   Disable an existing schedule
  run-due [options]   Execute all currently due workflow schedules
  daemon [options]    Run a long-lived scheduler that executes due workflows on
                      an interval
  help [command]      display help for command
```

### Help: local

Command: `cad local --help`

```text
Usage: cad local [options] [command]

Local-first stack bootstrap (Cloud dev + worker)

Options:
  -h, --help        display help for command

Commands:
  up [options]      Start the local ContextOS stack in lite mode or full Cloud
                    mode
  down [options]    Stop local Cloud dev processes and Supabase
  status [options]  Show local stack process status
  help [command]    display help for command
```

### Help: local up

Command: `cad local up --help`

```text
Usage: cad local up [options]

Start the local ContextOS stack in lite mode or full Cloud mode

Options:
  --port <n>             Port for Cloud web (default: 3000) (default: 3000)
  --lite                 Force lite mode (web only, no Docker/Supabase)
  --full                 Force full mode (Supabase + web + worker + runner)
  --reset-supabase       Run `supabase db reset` after start (destructive)
                         (default: false)
  --no-worker            Do not start local worker loop
  --no-runner            Do not start local runner daemon
  --no-install-web-deps  Skip npm install in cloud/apps/web
  --demo                 Seed disposable demo telemetry and usage data after
                         boot
  --json                 Output as JSON
  -h, --help             display help for command
```

### Help: local down

Command: `cad local down --help`

```text
Usage: cad local down [options]

Stop local Cloud dev processes and Supabase

Options:
  --no-supabase  Do not stop Supabase containers
  --json         Output as JSON
  -h, --help     display help for command
```

### Help: local status

Command: `cad local status --help`

```text
Usage: cad local status [options]

Show local stack process status

Options:
  --json      Output as JSON
  -h, --help  display help for command
```

### Help: runner

Command: `cad runner --help`

```text
Usage: cad runner [options] [command]

[experimental] Local runner daemon for Cloud agent runs (v3)

Options:
  -h, --help        display help for command

Commands:
  init [options]    Register a runner for this linked Cloud project and persist
                    local credentials
  start [options]   Start the local runner loop (polls for assignments and
                    reports results)
  status [options]  Show local runner configuration
  help [command]    display help for command
```

### Help: runner init

Command: `cad runner init --help`

```text
Usage: cad runner init [options]

Register a runner for this linked Cloud project and persist local credentials

Options:
  --name <name>   Runner name (default: local-runner-<hostname>)
  --project <id>  Cloud project id override (default: linked project)
  --mode <mode>   Workspace mode: worktree|inplace (default: "worktree")
  --apply         Auto-apply runner patch to root project (default: false)
  --json          Output as JSON
  -h, --help      display help for command
```

### Help: daemon

Command: `cad daemon --help`

```text
Usage: cad daemon [options] [command]

[experimental] Manage the ContextOS local daemon (real-time IDE backend)

Options:
  -h, --help        display help for command

Commands:
  start [options]   Start the ContextOS daemon server
  status [options]  Show daemon status
  stop [options]    Stop the running daemon
  help [command]    display help for command
```

### Help: doctor

Command: `cad doctor --help`

```text
Usage: cad doctor [options]

Validate prerequisites, key files, and localhost readiness

Options:
  --local-stack  Include Docker and Supabase CLI checks for `cad local up`
  --no-python    Skip optional Python runtime checks
  --json         Output as JSON
  -h, --help     display help for command
```

### Help: demo

Command: `cad demo --help`

```text
Usage: cad demo [options] [command]

Seed disposable sample data for localhost demos

Options:
  -h, --help      display help for command

Commands:
  seed [options]  Seed imported-session telemetry and optional Cloud usage
                  samples
  help [command]  display help for command
```

### Help: demo seed

Command: `cad demo seed --help`

```text
Usage: cad demo seed [options]

Seed imported-session telemetry and optional Cloud usage samples

Options:
  --cloud     Upload demo usage events to the linked Cloud project
  --json      Output as JSON
  -h, --help  display help for command
```

### Help: ingest

Command: `cad ingest --help`

```text
Usage: cad ingest [options]

Import external agent-session telemetry into .cad/telemetry/

Options:
  --file <path>    Path to a JSON telemetry file or directory
  --source <name>  Optional source hint:
                   claude_code|codex_cli|copilot|cursor|custom
  --json           Output as JSON
  -h, --help       display help for command
```

### Help: ui

Command: `cad ui --help`

```text
Usage: cad ui [options]

Launch a terminal dashboard for budgets, retrieval, queue triage, and local
stack health

Options:
  --id <runId>         Focus on a specific local run id
  --pane <name>        Initial pane:
                       overview|retrieval|waste|queue|sessions|artifacts|history|stack
  --interactive        Force interactive terminal mode
  --once               Render once and exit
  --watch              Refresh until interrupted
  --refresh <seconds>  Refresh interval when --watch is enabled (default: 2)
  -h, --help           display help for command
```

<!-- END GENERATED:cli-help-snapshots -->

---

## Learning Notes (Added)

### How to use this reference effectively

This file serves two purposes:

1. **A human-readable index** of commands and flags.
2. **A drift-detectable snapshot** of `cad --help` output (the generated block above).

If you update CLI behavior, regenerate the help snapshots (see `npm run docs:generate`) so the reference stays verifiable.

### Practical patterns (real-world usage)

- Prefer machine-readable output when scripting:

```powershell
node dist/cli.js check --json
node dist/cli.js ctx package --task "..." --json
```

- Use `--project-root` when running from a subdirectory or a mono-repo:

```powershell
cad --project-root C:\\path\\to\\repo ctx list
```

- When debugging “why did it pick these units?”, use diagnostics modes (where supported) and compare:
  lexical search vs semsearch vs package selection.

### Common CLI gotcha: npm flag stripping

As noted in the root README, some `npm run` invocations can swallow/strip `--flags`.
When you need flags, prefer:

- `node dist/cli.js ...` (after `npm run build`), or
- `npx tsx src/cli.ts ...` (dev mode), or
- `npm run cad -- <subcommand> -- --flag value`
