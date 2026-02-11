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

# Theory â†’ Practice Mapping (ContextOS)

This document connects the **research framing** (`agent-cognition-research/`) to the **runnable implementation** (`src/` + `cad` CLI).

The goal is to make the repo peer-review ready:

- claims should map to a protocol, a schema, or an invariant check,
- workflows should be reproducible and mechanically verifiable.

---

## Concept mapping table

| Concept                                       | Research location                                                        | Implementation surface                              | How you â€œdo itâ€                         |
| --------------------------------------------- | ------------------------------------------------------------------------ | --------------------------------------------------- | ------------------------------------------ |
| Context as compressed decision-shaping memory | `agent-cognition-research/core-concepts/context_fundamentals.md`         | Context units + retrieval                           | `cad ctx add/validate/index/package`       |
| Goals as control signals                      | `agent-cognition-research/core-concepts/goal_system.md`                  | Goals registry + invariants                         | `cad goal validate`                        |
| Goal â†” context feedback loop                | `agent-cognition-research/core-concepts/goal_context_interaction.md`     | Retrieval anchored to goals + related_context links | `cad ctx package --goal GOAL-###`          |
| Invariants constrain action space             | `agent-cognition-research/registries/invariants_registry.md` + protocols | Invariant Guardian                                  | `cad inv check` / `cad check`              |
| Decisions prevent re-litigation               | `agent-cognition-research/registries/decision_history.md`                | Decision history store                              | `cad dec validate`                         |
| Architectural map stays alive                 | `agent-cognition-research/registries/component_registry.md`              | Component store + dependency invariants             | `cad comp validate`                        |
| Iterative memory for long-horizon continuity  | `agent-cognition-research/protocols/iterative_memory.md`                 | Iteration store + â€œsingle in progressâ€ rule      | `cad iter start/end/validate/index`        |
| Retrieval efficiency                          | `agent-cognition-research/research/context_storage_and_retrieval.md`     | Retrieval algorithm + budget                        | `cad ctx package --budget ... --layer ...` |
| Observability / drift detection               | research + protocols                                                     | Metrics + invariant checks                          | `cad metrics`, `cad check`                 |
| Multi-agent handoff without server            | implicit in protocols                                                    | Bundle export/import                                | `cad bundle export/import`                 |

---

## How â€œcontext maintenanceâ€ becomes a runnable workflow

The research documents describe maintenance protocols (review cadence, decay, pruning).
In the MVP implementation, the repo operationalizes this via:

- Schema fields: `validity.reviewed`, `validity.review_interval_days`, `last_reviewed`
- Tooling: `cad metrics` lists overdue reviews
- Discipline: treat â€œoverdue contextâ€ like â€œfailing testsâ€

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

## â€œNo hallucinationsâ€ principle in this repo

This repository is structured to reduce â€œagent hallucinationâ€ risk by:

- making key state explicit (goals, decisions, invariants),
- validating the state mechanically (schemas + checks),
- generating indexes (so discovery doesnâ€™t rely on memory),
- forcing retrieval to be explicit and budgeted (`cad ctx package`).

If you want to add a new claim or principle:

1. record it as a context unit with explicit source references,
2. link it to goals/decisions via registries,
3. add an invariant if it must never be violated,
4. add a test if behavior changes.

---

## Worked example: â€œMake retrieval saferâ€

### Step 1 â€” Encode the intended behavior

- Context unit: â€œRetrieval must prioritize confirmed invariants over speculative assumptions.â€
- Decision: record why that ordering exists and what alternatives were considered.
- Invariant: add a check if it can be mechanically verified (e.g., required fields must be present, index must be up to date).

### Step 2 â€” Validate and test

```powershell
node dist/cli.js ctx validate
node dist/cli.js inv check
node dist/cli.js metrics
```

In CI, add/extend tests under `test/` to lock behavior.

---

## If you want ML training in the future (proposal, not present)

This repo currently has no training pipeline. If you want one, a coherent research/product path is:

1. Define an evaluation set of tasks (inputs) and expected actions (outputs).
2. Use `cad ctx package` as the â€œretrieval stepâ€ in the evaluation loop.
3. Compare:
   - baseline: no context packaging,
   - - full-text search,
   - - semantic-ish search,
   - - goal-anchored retrieval.
4. Track results as experiment logs under `docs/experiment-logs/` and iteration records under `Iterations/`.

This preserves the repoâ€™s â€œverifiable, local-firstâ€ posture while enabling empirical research.
