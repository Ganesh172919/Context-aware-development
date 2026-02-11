---
doc_id: DOC-LEARNING-PATH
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

# Learning Path (ContextOS as an Educational Repo)

This repository is designed to be read like:

- a research notebook (`agent-cognition-research/`), and
- a product prototype (`src/` + CLI workflows).

This document offers a structured way to learn the system by **doing**, while staying aligned with the repoâ€™s actual invariants.

---

## Module 0 â€” Orientation (15 minutes)

Read:

- `README.md` (repo overview)
- `docs/REPO_TOUR.md` (narrative walkthrough)
- `docs/ARCHITECTURE.md` (system boundaries + data flow)

Goal:

- understand what is _stored_, what is _generated_, and what is _validated_.

---

## Module 1 â€” Build and validate the repository (10 minutes)

```powershell
npm ci
npm run build
node dist/cli.js check
```

What you learned:

- there is a â€œhealth checkâ€ for the cognitive infrastructure,
- indexes are regeneratable and checked for drift.

---

## Module 2 â€” Read the â€œliving stateâ€ (20 minutes)

Run:

```powershell
node dist/cli.js metrics
node dist/cli.js goal list
node dist/cli.js dec list
node dist/cli.js inv list
node dist/cli.js comp list
```

Then open:

- `agent-cognition-research/registries/goals_registry.md`
- `agent-cognition-research/registries/decision_history.md`
- `agent-cognition-research/registries/invariants_registry.md`
- `agent-cognition-research/registries/component_registry.md`

What you learned:

- registries are â€œthe current map of intentâ€,
- they are format-sensitive and validated by tooling.

---

## Module 3 â€” Add a context unit (hands-on, 20â€“30 minutes)

1. Inspect the schema and examples:

- `docs/SCHEMA_REFERENCE.md`
- `docs/examples/context-unit.yml`

2. Add a unit:

```powershell
node dist/cli.js ctx add --from docs/examples/context-unit.yml
node dist/cli.js ctx index
node dist/cli.js check
```

3. Retrieve context:

```powershell
node dist/cli.js ctx package --task "Summarize the new context unit" --format summary
```

What you learned:

- context units are versioned and validated like code,
- retrieval is an explicit, budgeted packaging step (not â€œread all docsâ€).

---

## Module 4 â€” Use semantic-ish search (15 minutes)

```powershell
node dist/cli.js ctx search "invariant"
node dist/cli.js ctx semsearch "invariant guardian" --limit 10 --dims 512
```

What you learned:

- full-text search and hashed-vector similarity serve different purposes,
- semantic-ish search is deterministic and local-first.

---

## Module 5 â€” Record an iteration (optional, 30â€“45 minutes)

This repo includes the machinery for â€œiteration memoryâ€.
If `Iterations/units/` is empty, create one record via the CLI.

Suggested flow:

```powershell
node dist/cli.js iter start --objective "First iteration: establish baselines"
node dist/cli.js iter list

# do work...

node dist/cli.js iter end ITER-001 --success true --notes "Baseline established; docs validated"
node dist/cli.js iter index
node dist/cli.js check
```

What you learned:

- iteration records enforce â€œonly one in progressâ€,
- index regeneration is part of the workflow.

---

## Module 6 â€” Share state via bundle export/import (15 minutes)

```powershell
node dist/cli.js bundle export --out cad-bundle.json
node dist/cli.js bundle import --from cad-bundle.json --dry-run
```

What you learned:

- sharing does not require a server,
- import is non-destructive and conflict-aware.

---

## Module 7 â€” VS Code extension scaffold (optional, 30 minutes)

```powershell
npm run vscode:build
```

Then in VS Code:

- Run the debug configuration: **Run ContextOS VS Code Extension**
- Try the commands in the Command Palette: â€œContextOS: â€¦â€

What you learned:

- the extension is a thin wrapper around the CLI,
- logic stays centralized in `cad` to avoid drift.

---

## Exercises (turn learning into mastery)

### Exercise A â€” Add an invariant and enforce it

1. Propose a new invariant in `agent-cognition-research/registries/invariants_registry.md`.
2. Run `node dist/cli.js inv check`.
3. If it fails, fix the registry entry until it validates.
4. Record a decision in `decision_history.md` explaining why the invariant exists.

### Exercise B â€” Improve retrieval quality without adding bloat

Goal: get better `cad ctx package` output without adding long statements.

Ideas:

- split one large context unit into two smaller ones with clear scopes,
- add `related:` links to allow targeted expansion,
- tune `--layer` and `--budget` for your task.

### Exercise C â€” Bundle as a â€œhandoff artifactâ€

1. Export a bundle.
2. Pretend a second agent imports it in a clean repo.
3. Write a short checklist: what should the importer do first (check, metrics, package)?

---

## Next steps (advanced learning)

- Understand parsing rules and how to avoid breaking machine-parsed stores: `docs/EDGE_CASES.md`
- Study schemas as contracts (and extend them): `docs/SCHEMA_REFERENCE.md` + `src/*/*Schema.ts`
- Evaluate product hardening steps: `docs/QUALITY_REVIEW.md` + `docs/ROADMAP.md`
