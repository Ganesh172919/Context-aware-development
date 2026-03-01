# Context-Aware Development (ContextOS)

Local-first research + tooling for **persistent, validated, context-aware software development** with AI agents.

This repository contains:

- **Research infrastructure** (`agent-cognition-research/`) describing theory, protocols, registries, and experimental framing.
- A working **MVP product surface**: the `cad` CLI + a minimal VS Code extension scaffold + a small SDK.

> Core problem: agents forget why things exist, what they already built, and what success means.

## Table of Contents

- [What This Project Is](#what-this-project-is)
- [Repository Layout](#repository-layout)
- [Quickstart](#quickstart)
- [The “Data” in This Repo](#the-data-in-this-repo)
- [`cad` CLI (MVP)](#cad-cli-mvp)
- [VS Code Extension (Scaffold)](#vs-code-extension-scaffold)
- [Agent SDK (`cad-sdk`)](#agent-sdk-cad-sdk)
- [Reproducibility](#reproducibility)
- [Documentation](#documentation)
- [Project Status](#project-status)
- [License](#license)

## What This Project Is

ContextOS treats **context as a managed asset**:

- **Context units** are atomic, scoped, sourced, decision-shaping statements stored as YAML documents.
- **Goals** are “control signals” for agent behavior, stored as a validated registry.
- **Decisions** preserve rationale and alternatives so work compounds instead of resetting.
- **Invariants** constrain agent actions and prevent regressions.
- **Components** provide a living architecture map for discovery and dependency discipline.
- **Iterations** capture work units and state transitions for long-horizon continuity.

This is not a machine-learning training repository. There is **no model training pipeline** here. The “inference-like” workflows are retrieval and ranking of stored context (e.g., `cad ctx package`, `cad ctx semsearch`).

## Repository Layout

| Path                        | Purpose                                                                      |
| --------------------------- | ---------------------------------------------------------------------------- |
| `agent-cognition-research/` | Theory + protocols + registries + research agenda (cognitive infrastructure) |
| `Context/`                  | Live, file-backed context unit store (YAML docs in `.md` files)              |
| `Iterations/`               | Iteration memory store (YAML records + generated index)                      |
| `src/`                      | TypeScript source for CLI, stores, retrieval, analytics, bundling, SDK       |
| `schemas/`                  | JSON Schema artifacts (currently: context unit schema)                       |
| `test/`                     | `vitest` test suite for stores + retrieval + metrics                         |
| `context-ide/vscode/`       | VS Code extension scaffold that shells out to `cad`                          |

## Quickstart

Prereqs:

- Node.js (**>= 20**; CI runs Node **20** and **22**)
- npm

```powershell
npm ci
npm run build

# Sanity checks (schema + indexes + registry consistency)
node dist/cli.js check

# Run test suite
npm test

# Run full local quality gate (format, lint, build, checks, tests, coverage, eval, pack)
npm run local:verify
```

## The “Data” in This Repo

This repo’s primary “dataset” is its **structured Markdown/YAML stores**:

- Context units in `Context/` (validated against `src/context-engine/contextUnitSchema.ts`)
- Registries in `agent-cognition-research/registries/` (YAML code fences with strict parsing rules)
- Iteration records in `Iterations/units/` (YAML docs validated by `src/iteration-memory/iterationSchema.ts`)

Treat these files as first-class source code: they are versioned, validated, and consumed by tooling.

## `cad` CLI (MVP)

`cad` is the ContextOS CLI. It provides CRUD + validation + indexing + retrieval over the core stores.

### Install & Run

For production usage, install the published package and run `cad`:

```powershell
npm i -g context-aware-development
cad --help
cad check
```

For development, the CLI is built from TypeScript into `dist/`:

```powershell
npm run build
node dist/cli.js --help
```

There is also a dev-mode runner:

```powershell
npx tsx src/cli.ts --help
```

### Important npm flag note

On some npm versions, `npm run` may treat `--flag` arguments as npm config and strip them.
If you need CLI flags (e.g., `--json`, `ctx package --task`, `--format`), prefer:

- `npx tsx src/cli.ts ...` (dev), or
- `node dist/cli.js ...` (after `npm run build`)

Or use an extra `--` before flags:

- `npm run cad -- ctx list -- --json`
- `npm run cad -- ctx package -- --task "..." --goal GOAL-001 --format summary`

### Common commands

If you installed globally, use `cad ...`. If you're running from a repo checkout, replace `cad` with `node dist/cli.js` (after `npm run build`).

```powershell
# context (Context/)
cad ctx list
cad ctx validate
cad ctx index
cad ctx package --task "Add invariant check" --format summary
cad ctx package --task "Tune retrieval" --diagnostics --json
cad ctx semsearch "goal alignment" --limit 10
cad ctx semsearch "goal alignment" --backend embedding --embed-provider openai --embed-model text-embedding-3-small --limit 10
cad ctx embed warm --provider openai --model text-embedding-3-small
cad ctx eval --suite docs/eval/suites/retrieval-core.yml --mode package --top-k 10 --out docs/eval/latest/retrieval-report.json
cad ctx eval --suite docs/eval/suites/retrieval-solo-workflows.yml --mode package --top-k 10 --out docs/eval/latest/retrieval-report.solo.json
cad ctx eval --suite docs/eval/suites/retrieval-productivity.yml --mode package --top-k 10 --out docs/eval/latest/retrieval-report.productivity.json
cad ctx tune --suite docs/eval/suites/retrieval-core.yml docs/eval/suites/retrieval-solo-workflows.yml docs/eval/suites/retrieval-productivity.yml --mode package --objective worst_suite_recall --top-k 10 --out docs/eval/latest/retrieval-tune.multi.json
cad ctx suggest --from-diff
cad ctx suggest list --status open
cad ctx feedback add --task "Refactor retrieval" --accepted CTX-012 --rejected CTX-004 --strategy hybrid-v2
cad ctx doctor --json

# local agent (review-first; writes artifacts to .cad/runs/<runId>/, does not apply by default)
cad agent local run --requirement "Make local agent runs review-first by default"
cad agent local list --limit 10
cad agent local diff --id <runId>
cad agent local apply --id <runId>
cad agent local eval --suite docs/eval/suites/agent-local-smoke.yml --json

# goals / decisions / invariants / components
cad goal validate
cad dec validate
cad inv check
cad comp validate
cad comp audit
cad comp graph --format mermaid --out docs/component-graph.mmd

# analytics
cad metrics

# sharing (multi-agent bundle)
cad bundle export --out cad-bundle.json
cad bundle import --from cad-bundle.json --dry-run
```

See `docs/CLI_REFERENCE.md` for the full command reference.

## VS Code Extension (Scaffold)

The repo includes a minimal VS Code extension scaffold in `context-ide/vscode/` that shells out to the local `cad` CLI.

```powershell
npm run vscode:build
```

To run/debug:

- Open this repo in VS Code
- Run **Run ContextOS VS Code Extension** from the Run & Debug panel (uses `.vscode/launch.json`)

Extension commands:

- ContextOS: Run Invariant Check
- ContextOS: Run Local Agent (Staged)
- ContextOS: List Local Runs
- ContextOS: Show Run Diff
- ContextOS: Apply Run Patch
- ContextOS: Search Context Units
- ContextOS: Show Metrics
- ContextOS: Build Context Package
- ContextOS: Build Context Package for Active File
- ContextOS: Open Context Index
- ContextOS: Generate Context Suggestions
- ContextOS: Apply Context Suggestion
- ContextOS: Record Retrieval Feedback

Configuration:

- `contextos.cadCommand`: optional path to `cad` (otherwise uses `dist/cli.js` or `node_modules/.bin/cad` in the workspace).

## Agent SDK (`cad-sdk`)

`src/cad-sdk/` is a minimal, dependency-light SDK intended for integrating ContextOS into agent runtimes.

Key type:

- `ContextProvider` (mirrors `cad ctx package` retrieval logic programmatically)

Example (TypeScript):

```ts
import { ContextProvider } from 'context-aware-development';

const provider = new ContextProvider({ projectRoot: process.cwd() });
const text = await provider.buildPackageText({ task: 'goal alignment', format: 'summary' });
console.log(text);
```

See `docs/API_REFERENCE.md` for the full SDK surface.

## Reproducibility

This project is designed to be local-first and deterministic:

- registries are plain Markdown + YAML,
- validation is strict (`zod` schemas),
- “semantic” search uses deterministic feature hashing (no remote embedding calls).

Recommended reproducibility checks:

```powershell
npm ci
npm run build
node dist/cli.js check
npm test
```

See `docs/REPRODUCIBILITY.md` for a complete report and step-by-step procedure.

## Documentation

Start here:

- `docs/README.md`

Most used:

- `docs/ARCHITECTURE.md`
- `docs/CLI_REFERENCE.md`
- `docs/SCHEMA_REFERENCE.md`
- `docs/DEVELOPER_GUIDE.md`
- `docs/BOOTSTRAP.md`
- `docs/ROADMAP.md`

Navigation / learning:

- `docs/REPO_TOUR.md`
- `docs/FILE_CATALOG.md`
- `docs/FILE_INVENTORY.md`
- `docs/LEARNING_PATH.md`
- `docs/TROUBLESHOOTING.md`

## Project Status

- The CLI + stores + validations + local retrieval are implemented and tested.
- Proactive context suggestion workflows (`cad ctx suggest ...`) are implemented with explicit apply/dismiss lifecycle.
- Retrieval feedback capture and feedback-aware tuning are implemented (`cad ctx feedback ...`, `cad ctx tune --feedback-file ...`).
- Context quality guardrails are implemented (`cad ctx doctor`).
- Iteration memory includes committed, validated records under `Iterations/units/` for deterministic adoption and release evidence workflows.
- VS Code extension is a scaffold and shells out to `cad` (thin wrapper; logic stays in CLI/stores).

## License

MIT (see `LICENSE`).

## Legacy README (Archive)

The repository’s original short-form root README (prior to the CLI/tooling expansion) is preserved in:

- `docs/archive/README_legacy_2026-01-30.md`

---

## Learning Notes (Added)

### A mental model that matches the implementation

ContextOS is easiest to understand if you separate three layers:

1. **Stores (machine-parsed)**: the “memory” the tooling operates on (YAML-in-`.md`).
2. **Tooling (CLI + SDK)**: deterministic operations over those stores.
3. **Governance (checks + evals + evidence)**: automated gates that prevent drift and regressions.

```text
                (1) Stores (authoritative)
  ┌──────────────────────────────────────────────┐
  │ Context/                agent-cognition-...  │
  │ - seed_context.md       - registries/*.md    │
  │ - units/CTX-###.md      Iterations/units/*   │
  └───────────────┬──────────────────────────────┘
                  │ validate/index/retrieve
                  v
        (2) Tooling (deterministic)
  ┌──────────────────────────────────────────────┐
  │ cad CLI (dist/cli.js)    cad-sdk (ContextProvider) │
  └───────────────┬──────────────────────────────┘
                  │ verify/eval/evidence
                  v
          (3) Governance (gates)
  ┌──────────────────────────────────────────────┐
  │ cad check, npm test, docs:verify, eval gates │
  └──────────────────────────────────────────────┘
```

Practical implication: when something “feels inconsistent”, ask which layer is out of date:

- a store entry is wrong/stale,
- the CLI/SDK behavior doesnâ€™t match the intended store contract,
- a governance check is missing or too weak.

### A concrete end-to-end workflow (what to do on a real task)

Example scenario: you want to implement “prevent accidental edits to generated indexes”.

1. **Start by retrieving context** (so you donâ€™t re-derive constraints):

```powershell
node dist/cli.js ctx package --task "Prevent accidental edits to generated indexes" --format summary
```

2. **Run the health gate** (so you start from a known-good baseline):

```powershell
node dist/cli.js check
```

3. **Do the code change**, then update memory artifacts as needed:

- if your change introduces a new long-lived constraint: add an invariant (`cad inv ...` workflow),
- if it explains a “why”: record a decision entry (decision history registry),
- if itâ€™s a scoped “fact that enables future decisions”: add/update a context unit.

4. **Regenerate what is designed to drift**:

```powershell
node dist/cli.js ctx index
node dist/cli.js iter index
```

5. **Close the loop**:

```powershell
npm test
node dist/cli.js check
```

### Common edge cases (these bite new contributors)

- **Generated indexes are strict**: `Context/index.md` and `Iterations/index.md` must match deterministic generator output exactly; any hand edits will fail `cad check`.
- **Some `.md` files are YAML-only**: `Context/units/*.md` and `Iterations/units/*.md` are parsed as YAML documents even though they have a Markdown extension; do not add Markdown prose.
- **Registries are format-sensitive**: registry parsing uses marker/heading anchors and “first YAML fence after anchor” rules; adding a second `yaml` fence in the wrong place can break parsing.
- **Budgets are in characters**: `cad ctx package --budget` applies to YAML size, which is not the same as “LLM tokens”; keep units concise and use links (`related:`) instead of duplication.

### Learning exercise (10 minutes)

1. Pick one context unit ID from `Context/index.md`.
2. Run:

```powershell
node dist/cli.js ctx get CTX-007
node dist/cli.js ctx package --task "What does this unit constrain?" --format summary --budget 2000
```

3. Answer (in your own notes):

- what decision would be worse without this unit?
- how would you know itâ€™s stale (what evidence/reference would drift)?
