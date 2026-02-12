---
doc_id: DOC-BOOTSTRAP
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

# Bootstrapping ContextOS in a New Repository

This document describes how to adopt the ContextOS storage conventions and workflows in a different codebase.

ContextOS is built around **structured, validated, plain-text stores**. Bootstrapping is mostly:

- creating the expected files/folders,
- keeping the required headings and YAML code fences,
- running `cad` commands to validate and generate indexes.

## Prerequisites

- Node.js (CI uses Node 22)
- npm

## Step-by-step bootstrap

### 1) Copy the cognitive infrastructure (theory + registries)

From this repository, copy these into your target repo:

- `agent-cognition-research/` (core concepts, protocols, templates, registries)
- `Context/README.md` (optional but recommended)
- `Iterations/README.md` (optional but recommended)

At minimum, ensure the registries exist under:

- `agent-cognition-research/registries/`
  - `goals_registry.md`
  - `decision_history.md`
  - `invariants_registry.md`
  - `component_registry.md`

### 2) Create the context store

Create:

- `Context/seed_context.md` (optional; multi-doc YAML supported)
- `Context/units/` (directory for per-unit files)

Then generate the index:

```powershell
node dist/cli.js ctx index
```

If you don’t have `dist/` yet, run via dev mode:

```powershell
npx tsx src/cli.ts ctx index
```

### 3) Create at least one primary goal

The goals registry validator expects at least one primary goal, and at most one active primary goal.

You can:

- manually edit the YAML list inside the `## Current Goals` code fence, or
- use `cad goal add` with a YAML draft file.

Example draft format: `docs/examples/goal.yml` (in this repo).

### 4) Validate stores

Run the quality gate:

```powershell
node dist/cli.js check
```

If it fails, the error output will tell you which store or index drifted.

### 5) Integrate into your workflow

Recommended minimum:

- make `cad check` part of CI,
- use `cad ctx package` to build prompt-sized context bundles for tasks,
- require updates to registries (goals/decisions/components/invariants) for significant changes.

## Notes on file format fragility

Registries are parsed from specific headings and code fences. If you rename headings, parsing will break unless you update the store code accordingly.

See `docs/SCHEMA_REFERENCE.md` for exact headings/structure.

---

## Learning Notes (Added)

### What `cad init` is actually doing

Bootstrap is intentionally minimal and filesystem-based. At a high level it:

- creates a `.cad/project.json` manifest so commands can discover the project root and default store locations,
- creates/initializes `Context/` and `Iterations/` stores,
- creates the research registries (goals/invariants/components/decisions) in the expected parseable shapes,
- generates the drift-checked indexes (`Context/index.md`, `Iterations/index.md`) unless `--no-index` is used.

### Real-world adoption strategy (practical)

If you are integrating ContextOS into an existing codebase, a low-friction approach is:

1. Run `cad init`.
2. Add 1-3 goals and 1-3 invariants that reflect your real constraints (not aspirational ones).
3. Capture a small seed context: purpose + one architectural intent + one constraint.
4. Put `cad check` into CI early, even if you start with advisory status.

### Edge cases to plan for

- Existing repos may already have a `Context/` directory or docs conventions; decide whether to keep names or configure
  alternate paths in `.cad/project.json`.
- Teams often want a shared retrieval profile; version the profile YAML and refer to it by name in scripts, rather than
  duplicating flags.
