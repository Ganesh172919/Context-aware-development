---
doc_id: DOC-REPO-TOUR
owner: ContextOS Maintainers
audience:
  - engineer
  - maintainer
status: active
last_verified: 2026-02-11
review_cycle_days: 30
source_of_truth: narrative
depends_on: []
---

# Repository Tour (ContextOS / Context-Aware Development)

This repository is organized as an **open-ended research + engineering lab** for "context-aware development" with AI agents.
It contains both:

1. **Theory + protocols** (how to think and operate), and
2. A working **MVP implementation** (how the theory becomes runnable tools).

If you only remember one thing: **ContextOS treats context as a versioned, validated asset—closer to "code" than "notes".**

---

## What ContextOS _is_ (in this repo)

ContextOS (the implementation in `src/` + the stores under `Context/`, `Iterations/`, and `agent-cognition-research/registries/`) provides:

- A **data model** for agent memory:
  - **Context Units** (atomic decision-shaping statements)
  - **Goals** (control signals with hierarchy + invariants)
  - **Decisions** (rationale + alternatives + consequences)
  - **Invariants** (things that must remain true)
  - **Components** (living architecture map + dependencies)
  - **Iterations** (time-bounded work records for continuity)
- A **CLI (`cad`)** for CRUD + validation + indexing + retrieval + bundling.
- A small **SDK (`cad-sdk`)** to reuse the retrieval logic programmatically.
- A **VS Code extension scaffold** that shells out to the CLI (to avoid drift).

## What ContextOS _is not_ (currently)

This is **not** a model training repository:

- No datasets for model training
- No fine-tuning scripts
- No evaluation harness for model weights
- No hosted inference service

When this repo says "semantic search", it means **deterministic hashed-vector similarity** (feature hashing) implemented locally (see `src/context-engine/semanticSearch.ts`).

---

## A 10-minute "tour" workflow (hands-on)

From the repo root:

```powershell
npm ci
npm run build

# Repository health check: schemas + invariants + index drift
node dist/cli.js check

# See what the repo currently contains (counts + warnings)
node dist/cli.js metrics

# Build a context package for a task (what an agent would load)
node dist/cli.js ctx package --task "Explain ContextOS to a new contributor" --format summary

# Search context units by deterministic semantic-ish similarity
node dist/cli.js ctx semsearch "goal alignment" --limit 10
```

If `cad check` is the "unit test" of your cognitive infrastructure, `cad metrics` is the "observability dashboard".

---

## Repo mental model

Think of the repository as three layers that continuously feed each other:

```text
┌─────────────────────────────────────────────────────────────┐
│  Theory & Protocols (agent-cognition-research/)              │
│  - definitions: what "context" means                         │
│  - protocols: how to capture / update / validate             │
│  - registries: current goals, decisions, invariants,         │
│                components (living state)                     │
└───────────────┬─────────────────────────────────────────────┘
                │ influences
                v
┌─────────────────────────────────────────────────────────────┐
│  Stores ("Data")                                             │
│  - Context/ (context units, schema validated)                │
│  - Iterations/ (work records, schema validated, indexed)     │
│  - agent-cognition-research/registries/ (YAML-in-Markdown)   │
└───────────────┬─────────────────────────────────────────────┘
                │ consumed by
                v
┌─────────────────────────────────────────────────────────────┐
│  Tooling (src/ + context-ide/vscode/)                        │
│  - `cad` CLI: validate / index / retrieve / share            │
│  - SDK: programmatic retrieval                               │
│  - IDE scaffold: ergonomics + discovery                      │
└─────────────────────────────────────────────────────────────┘
```

The "data" is plain text, but it is **not free-form**:

- context units are validated against strict schemas,
- registries are parsed using strict Markdown heading + YAML fence rules,
- indexes are generated and checked for drift.

---

## Where things live (orientation)

### Research infrastructure (`agent-cognition-research/`)

This folder is intentionally framed as **cognitive infrastructure** (not narrative docs).

- `agent-cognition-research/core-concepts/`  
  Foundational definitions (what context is, how goals work, how they interact).
- `agent-cognition-research/protocols/`  
  Operating procedures: how an agent should behave when updating context, tracking work, etc.
- `agent-cognition-research/registries/`  
  "Living state" registries (goals, decisions, invariants, components). The CLI parses these.
- `agent-cognition-research/research/`  
  Longer-form research notes and agendas.
- `agent-cognition-research/templates/`  
  Human-facing templates that shape how information is recorded.

### Context store (`Context/`)

The store is a **validated set of atomic context units**.

- `Context/seed_context.md`  
  Multi-document YAML inside a Markdown file (a preamble is allowed before the first `---` marker).
- `Context/units/CTX-###.md`  
  Single YAML documents (do not add Markdown prose here; use YAML comments if you need annotations).
- `Context/index.md`  
  Generated index (do not manually edit; regenerate via `cad ctx index`).

### Iteration store (`Iterations/`)

Iteration memory is a store of work records meant to make long-horizon progress reviewable.

- `Iterations/README.md`  
  Human guide to the intended iteration workflow.
- `Iterations/index.md`  
  Generated index (do not manually edit; regenerate via `cad iter index`).
- `Iterations/units/ITER-###.md`  
  (May be empty in a fresh repo) One YAML document per iteration.

### Implementation (`src/`)

The MVP product is implemented in TypeScript:

- CLI entrypoint: `src/cli.ts`
- Command modules: `src/cli/*.ts`
- Stores (parsing + validation + invariants): `src/*-*/**Store.ts`
- Schemas (Zod): `src/*-*/**Schema.ts`
- Retrieval + search: `src/context-engine/retrieval.ts`, `src/context-engine/semanticSearch.ts`
- SDK: `src/cad-sdk/`

### IDE integration (`context-ide/vscode/`)

A minimal VS Code extension scaffold:

- Builds with `npm run vscode:build`
- Runs in an Extension Host for debugging via `.vscode/launch.json`
- Shells out to `cad` so CLI remains the single source of truth

### Documentation (`docs/`)

Repository-wide engineering documentation:

- Architecture, schemas, CLI reference
- Reproducibility, experiments, benchmarking, deployment guidance
- Quality review and roadmap

Start at `docs/README.md`.

---

## Source-of-truth vs generated files (important)

Some files are **machine-derived** and intentionally regeneratable.
Treat them like build artifacts: edit the source store, then regenerate.

| File                      | Status       | What to do                            |
| ------------------------- | ------------ | ------------------------------------- |
| `Context/index.md`        | generated    | regenerate via `cad ctx index`        |
| `Iterations/index.md`     | generated    | regenerate via `cad iter index`       |
| `dist/`                   | build output | regenerate via `npm run build`        |
| `context-ide/vscode/out/` | build output | regenerate via `npm run vscode:build` |

If you manually edit generated artifacts, you should expect `cad check` to fail or your changes to be overwritten by regeneration.

---

## Key workflows (what "using ContextOS" means here)

### 1) Add / update a context unit (Context Store)

1. Start from the schema (`docs/SCHEMA_REFERENCE.md`) and examples (`docs/examples/context-unit.yml`).
2. Add a unit:

```powershell
node dist/cli.js ctx add --from docs/examples/context-unit.yml
node dist/cli.js ctx index
node dist/cli.js check
```

### 2) Maintain goals / decisions / invariants / components (Registries)

Use the CLI to validate registries before and after edits:

```powershell
node dist/cli.js goal validate
node dist/cli.js dec validate
node dist/cli.js inv check
node dist/cli.js comp validate
```

### 3) Build a "context package" for a task (agent-facing retrieval)

```powershell
node dist/cli.js ctx package --task "Refactor semantic search scoring" --format summary --budget 4000 --layer 3
```

Practical pattern:

- start with `--format summary` for humans,
- use `--format yaml` when injecting into an agent prompt,
- use `--json` when building programmatic integrations.

### 4) Share state between agents without a server (Bundles)

```powershell
node dist/cli.js bundle export --out cad-bundle.json
node dist/cli.js bundle import --from cad-bundle.json --dry-run
```

---

## Where to go next

- Deep architecture + module boundaries: `docs/ARCHITECTURE.md`
- Full CLI reference: `docs/CLI_REFERENCE.md`
- Storage + schema details: `docs/SCHEMA_REFERENCE.md`
- Reproducibility and determinism: `docs/REPRODUCIBILITY.md`
- Roadmap: `docs/ROADMAP.md`

---

## Learning Notes (Added)

### A 30-minute "hands-on" repo tour (practical)

If you want to turn this tour into an actual experience:

1. Run the health gate:

```powershell
node dist/cli.js check
```

2. List stores:

```powershell
node dist/cli.js ctx list --limit 5
node dist/cli.js goal list
```

3. Build a small context package and inspect what was selected:

```powershell
node dist/cli.js ctx package --task "Understand retrieval strategy" --format summary --budget 2000
```

4. Run one eval suite (generates a report artifact):

```powershell
node dist/cli.js ctx eval --suite docs/eval/suites/retrieval-core.yml --mode package --top-k 10 --json --out docs/eval/latest/retrieval-report.json
```

### What to watch for while exploring

- You will see many `.md` files that are actually YAML stores; treat them as data contracts.
- When you see "generated" docs/indexes, prefer regenerating via the documented command over editing by hand.
