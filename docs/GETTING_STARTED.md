---
doc_id: DOC-GETTING-STARTED
owner: ContextOS Maintainers
audience:
  - engineer
  - maintainer
status: active
last_verified: 2026-03-20
review_cycle_days: 30
source_of_truth: hybrid
depends_on:
  - README.md
  - docs/CLI_REFERENCE.md
  - docs/API_REFERENCE.md
  - context-ide/vscode/README.md
---

# Getting Started with ContextOS

ContextOS is a local-first, CLI-first developer product. The fastest path to useful output is:

1. install or build the `cad` CLI
2. bootstrap the repository stores with `cad init`
3. validate the repo with `cad check`
4. use the `Retrieve -> Profile -> Run -> Optimize -> Triage` loop for day-to-day workflows

## Prerequisites

- Node.js 20+
- npm
- Git if you want staged local-agent runs
- Python 3.11+ only if you plan to run the optional Labs smoke test or regenerate the research paper PDF

## Option A: Use the published package

```powershell
npm install -g context-aware-development
cad --version
cad --help
```

## Option B: Work from a repository checkout

```powershell
npm ci
npm run build
npm test
node dist/cli.js check
```

For a full release-grade verification pass:

```powershell
npm run release:verify
```

## Bootstrap a repository

Run `cad init` from the repository root you want ContextOS to manage:

```powershell
cd C:\path\to\your-repo
cad init
```

`cad init` creates the local-first project scaffold without overwriting existing files. The baseline includes:

- `.cad/project.json` for store discovery
- `.cad/config.yaml` for local configuration defaults
- `.cad/secrets.example.json` as a non-secret template for provider keys
- `Context/` for context units
- `Iterations/` for iteration records
- `agent-cognition-research/registries/` for goals, decisions, invariants, and component registries
- generated `Context/index.md` and `Iterations/index.md` unless you pass `--no-index`

## Seed the baseline

After bootstrap, edit the generated files so retrieval has something meaningful to work with:

- `Context/seed_context.md`
- `agent-cognition-research/registries/goals_registry.md`
- `agent-cognition-research/registries/invariants_registry.md`
- `agent-cognition-research/registries/component_registry.md`

Then verify the repository state:

```powershell
cad check
```

## Core CLI workflows

Retrieve context with a token-aware budget:

```powershell
cad ctx search "release verification"
cad ctx package "Trace the local agent execution flow" --budget-tokens 1200 --format summary
```

Profile the run before spending tokens:

```powershell
cad agent local profile --requirement "Add a smoke test for install-from-package" --validation-profile fast --budget-tokens 1200 --json
```

Run the review-first local agent:

```powershell
cad local up --lite --demo
cad ui --once
cad agent local run --requirement "Add a smoke test for install-from-package" --mode staged --validation-profile fast --budget-tokens 1200 --emit-trace
cad agent local list
cad agent local status --id <run-id>
cad agent local diff --id <run-id>
cad optimize report --id <run-id>
cad agent local apply --id <run-id>
cad metrics --agent-cost --json
```

`staged` mode is the default and uses a git worktree. If the repository is not worktree-capable, use `--mode inplace`.

Validation modes:

- `fast`: default interactive path for bounded edits on localhost
- `standard`: broader validation for normal review-first runs
- `strict`: release-grade validation, including `local:verify` when available

## Provider configuration

Provider defaults live in `.cad/config.yaml`. Secrets should come from environment variables or an untracked `.cad/secrets.json` copied from `.cad/secrets.example.json`.

Example environment configuration:

```powershell
$env:GEMINI_API_KEY = "..."
$env:OPENAI_API_KEY = "..."
```

The local agent also supports per-run overrides:

```powershell
cad agent local run --requirement "Harden the daemon docs" --provider gemini --model gemini-2.5-flash
```

For the zero-intervention localhost path, Node.js 20 + npm are sufficient. Cloud, VS Code, research generation, and the Python labs runtime remain optional.

## Optional product lanes

- Cloud: `cad cloud ...` adds hosted project sync, artifacts, usage, and billing without replacing the local CLI.
- VS Code: `context-ide/vscode/` wraps stable CLI commands inside the editor.
- Daemon: `cad daemon ...` is experimental and mainly supports opt-in IDE workflows.
- Labs runtime: `platform/` is an experimental Python lane with its own smoke test and HTTP server.
- Research outputs: `research/` contains the generated paper, diagrams, and measured repository snapshot.

## Recommended reading

- `docs/CLI_REFERENCE.md`
- `docs/API_REFERENCE.md`
- `docs/ARCHITECTURE.md`
- `docs/TOKEN_INTELLIGENCE.md`
- `docs/LOCAL_AGENT_WALKTHROUGH.md`
- `docs/NEXT_GEN_PRODUCT_PLAN.md`
- `docs/TRACE_SCHEMA.md`
- `docs/DAEMON_PROTOCOL.md`
- `research/README.md`
