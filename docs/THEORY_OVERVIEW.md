---
doc_id: DOC-THEORY-OVERVIEW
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

# Theory Overview (Agent Cognition Research Infrastructure)

This repositoryâ€™s theoretical foundation is implemented as living documents under `agent-cognition-research/`.
This file provides an engineering-friendly overview and map of that content.

> Important: the research folder is treated as **cognition infrastructure**, not narrative documentation. It is intended to be loaded and used by agents.

## Core definitions

### Context (what it means here)

Source: `agent-cognition-research/core-concepts/context_fundamentals.md`

In this repository, **context** is defined as:

- compressed,
- high-signal,
- decision-shaping memory
  that reduces the need to â€œre-deriveâ€ system understanding on every session.

The â€œsix pillarsâ€ described in the repo provide a conceptual checklist:

- system purpose,
- stable invariants,
- architectural intent,
- constraints,
- known tradeoffs,
- system boundaries.

### Goals (what they are here)

Source: `agent-cognition-research/core-concepts/goal_system.md`

Goals are treated as **control signals** for agent behavior:

- primary goal: the singular long-horizon objective,
- secondary goals: supporting objectives serving the primary goal,
- operational goals: immediate actionable targets.

This framing emphasizes:

- explicit non-goals as guardrails,
- conflict resolution via priority ordering,
- goal evolution as the system learns and constraints change.

### Goalâ€“context interaction

Source: `agent-cognition-research/core-concepts/goal_context_interaction.md`

The repoâ€™s stated relationship:

- context defines **how** to act safely and consistently,
- goals define **why** to act (direction).

When context and goals conflict:

- goals set direction,
- context constrains execution (and may also be stale, requiring review).

## Operational protocols (how agents should behave)

Sources:

- `agent-cognition-research/protocols/agent_protocols.md`
- `agent-cognition-research/protocols/context_capture_protocol.md`
- `agent-cognition-research/protocols/agent_self_tracking.md`

Key operational patterns described:

- **Pre-action assessment**:
  - load relevant context and active goals,
  - check invariants,
  - verify alignment before modifying the system.
- **Post-action update**:
  - update context only when intent/constraints change,
  - record significant decisions,
  - maintain registry consistency.
- **Context capture**:
  - store only decision-shaping knowledge,
  - enforce signal density and non-redundancy,
  - ensure explicit scope and source attribution.
- **Self-tracking**:
  - consult registries before building,
  - track assumptions and stability classification,
  - avoid the â€œblank slate fallacyâ€.

## Iterative memory (long-horizon continuity)

Source: `agent-cognition-research/protocols/iterative_memory.md`

The repository proposes iteration records as a memory primitive for:

- avoiding redundant rebuilding,
- preserving intent across refactors,
- reconstructing rationale for past changes.

The implementation counterpart is the `Iterations/` store plus `cad iter ...` commands.

## Research agenda and evaluation framing

Source: `agent-cognition-research/research/research_agenda.md`

The agenda defines themes and example metrics such as:

- retrieval efficiency and precision,
- decision accuracy and error correlation,
- goal alignment and drift rate,
- redundancy and regression rates.

The implemented â€œinstrumentationâ€ in this repo today is:

- strict schema validation,
- `cad check` (consistency gate),
- `cad metrics` (local counts + warnings),
  with further experimental harnessing called out as future work (`docs/ROADMAP.md`).

## How this connects to the implementation

The theory is reflected in concrete product surfaces:

- Context units (theory: atomic, scoped memory) â†’ `Context/` + `cad ctx ...`
- Goals (theory: control signals) â†’ `goals_registry.md` + `cad goal ...`
- Decisions (theory: rationale preservation) â†’ `decision_history.md` + `cad dec ...`
- Invariants (theory: non-negotiable constraints) â†’ `invariants_registry.md` + `cad inv ...` + `cad check`
- Iterations (theory: long-horizon continuity) â†’ `Iterations/` + `cad iter ...`
- Retrieval pathways (theory: minimal viable context package) â†’ `cad ctx package` + `cad-sdk` `ContextProvider`
