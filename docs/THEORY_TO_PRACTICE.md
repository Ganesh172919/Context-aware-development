---
doc_id: DOC-THEORY-TO-PRACTICE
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

# Theory → Practice Mapping (ContextOS)

This document connects the **research framing** (`agent-cognition-research/`) to the **runnable implementation** (`src/` + `cad` CLI).

The goal is to make the repo peer-review ready:

- claims should map to a protocol, a schema, or an invariant check,
- workflows should be reproducible and mechanically verifiable.

---

## Concept mapping table

| Concept                                       | Research location                                                        | Implementation surface                              | How you “do it”                            |
| --------------------------------------------- | ------------------------------------------------------------------------ | --------------------------------------------------- | ------------------------------------------ |
| Context as compressed decision-shaping memory | `agent-cognition-research/core-concepts/context_fundamentals.md`         | Context units + retrieval                           | `cad ctx add/validate/index/package`       |
| Goals as control signals                      | `agent-cognition-research/core-concepts/goal_system.md`                  | Goals registry + invariants                         | `cad goal validate`                        |
| Goal ↔ context feedback loop                  | `agent-cognition-research/core-concepts/goal_context_interaction.md`     | Retrieval anchored to goals + related_context links | `cad ctx package --goal GOAL-###`          |
| Invariants constrain action space             | `agent-cognition-research/registries/invariants_registry.md` + protocols | Invariant Guardian                                  | `cad inv check` / `cad check`              |
| Decisions prevent re-litigation               | `agent-cognition-research/registries/decision_history.md`                | Decision history store                              | `cad dec validate`                         |
| Architectural map stays alive                 | `agent-cognition-research/registries/component_registry.md`              | Component store + dependency invariants             | `cad comp validate`                        |
| Iterative memory for long-horizon continuity  | `agent-cognition-research/protocols/iterative_memory.md`                 | Iteration store + “single in progress” rule         | `cad iter start/end/validate/index`        |
| Retrieval efficiency                          | `agent-cognition-research/research/context_storage_and_retrieval.md`     | Retrieval algorithm + budget                        | `cad ctx package --budget ... --layer ...` |
| Typed semantic memory graph                   | knowledge graph / relation-typing concepts                                | Cognition graph layer                               | `cad graph build/stats/neighbors`          |
| Protocols as executable plans                 | protocol/checklist framing in research + invariants                       | Deterministic HTN planner + task sessions           | `cad plan task`, `cad task start/...`      |
| Observability / drift detection               | research + protocols                                                     | Metrics + invariant checks                          | `cad metrics`, `cad check`                 |
| Multi-agent handoff without server            | implicit in protocols                                                    | Bundle export/import + runtime merge + leases       | `cad bundle export/import`, `cad leases`   |

---

## How “context maintenance” becomes a runnable workflow

The research documents describe maintenance protocols (review cadence, decay, pruning).
In the MVP implementation, the repo operationalizes this via:

- Schema fields: `validity.reviewed`, `validity.review_interval_days`, `last_reviewed`
- Tooling: `cad metrics` lists overdue reviews
- Discipline: treat “overdue context” like “failing tests”

Recommended practice:

```powershell
# weekly / per-PR
node dist/cli.js check
node dist/cli.js metrics

# quarterly
node dist/cli.js ctx validate
node dist/cli.js ctx index
```

---

## “No hallucinations” principle in this repo

This repository is structured to reduce “agent hallucination” risk by:

- making key state explicit (goals, decisions, invariants),
- validating the state mechanically (schemas + checks),
- generating indexes (so discovery doesn’t rely on memory),
- forcing retrieval to be explicit and budgeted (`cad ctx package`).

If you want to add a new claim or principle:

1. record it as a context unit with explicit source references,
2. link it to goals/decisions via registries,
3. add an invariant if it must never be violated,
4. add a test if behavior changes.

---

## Worked example: “Make retrieval safer”

### Step 1 — Encode the intended behavior

- Context unit: “Retrieval must prioritize confirmed invariants over speculative assumptions.”
- Decision: record why that ordering exists and what alternatives were considered.
- Invariant: add a check if it can be mechanically verified (e.g., required fields must be present, index must be up to date).

### Step 2 — Validate and test

```powershell
node dist/cli.js ctx validate
node dist/cli.js inv check
node dist/cli.js metrics
```

In CI, add/extend tests under `test/` to lock behavior.

---

## Learning Notes (Added)

### A simple “mapping table” mental model

```text
Theory primitive     -> Store                 -> CLI/SDK operation            -> Artifact/evidence
-----------------------------------------------------------------------------------------------------
Context              -> Context/              -> cad ctx package / ctx eval    -> retrieval reports JSON
Goals                -> goals_registry.md     -> cad goal validate / doctor    -> doctor report output
Decisions            -> decision_history.md   -> cad dec add / validate        -> updated registry (auditable why)
Invariants           -> invariants_registry   -> cad inv check / cad check     -> pass/fail with remediation hints
Iterations           -> Iterations/           -> cad iter start/end/index      -> iteration records + drift-free index
```

### Practical edge case: “theory says X, code does Y”

If you notice a mismatch between conceptual docs and implementation behavior:

1. Treat it as a real bug (either docs are stale, or code drifted).
2. Capture a reference trail (where the claim is stated + where the behavior is observed).
3. Fix the smaller surface first (often docs), then decide whether behavior should change.

This avoids “silent divergence” where future work compounds on a false assumption.

## If you want ML training in the future (proposal, not present)

This repo currently has no training pipeline. If you want one, a coherent research/product path is:

1. Define an evaluation set of tasks (inputs) and expected actions (outputs).
2. Use `cad ctx package` as the “retrieval step” in the evaluation loop.
3. Compare:
   - baseline: no context packaging,
   - - full-text search,
   - - semantic-ish search,
   - - goal-anchored retrieval.
4. Track results as experiment logs under `docs/experiment-logs/` and iteration records under `Iterations/`.

This preserves the repo’s “verifiable, local-first” posture while enabling empirical research.
