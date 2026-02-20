# Agent Cognition Research Infrastructure

> This is not documentation. This is agent cognition infrastructure.

## Core Problem Statement

Agents forget why things exist, what they already built, and what success actually means.

This folder exists to solve this fundamental problem in agentic systems by providing:

- Continuity maintenance (persistent understanding across iterations)
- Decision archaeology (understanding past choices and tradeoffs)
- Goal alignment (actions synchronized with long-term objectives)
- Redundancy prevention (avoiding rebuilding solved problems)
- Incremental improvement (systems that compound, not reset)

## Folder Structure

```
agent-cognition-research/
|-- core-concepts/
|   |-- context_fundamentals.md
|   |-- goal_system.md
|   |-- goal_context_interaction.md
|   `-- agent_reasoning_patterns.md          # NEW
|-- protocols/
|   |-- agent_protocols.md
|   |-- agent_self_tracking.md
|   |-- iterative_memory.md
|   |-- context_capture_protocol.md
|   `-- context_conflict_resolution_protocol.md  # NEW
|-- registries/
|   |-- component_registry.md
|   |-- invariants_registry.md
|   |-- goals_registry.md
|   `-- decision_history.md
|-- research/
|   |-- research_agenda.md
|   |-- context_granularity.md
|   |-- context_storage_and_retrieval.md
|   |-- context_value_and_decay.md
|   |-- multi_agent_coordination.md          # NEW
|   |-- agent_trust_and_verification.md      # NEW
|   |-- failure_taxonomy_and_recovery.md     # NEW
|   |-- emergent_reasoning_and_metacognition.md  # NEW
|   |-- benchmarking_methodology.md          # NEW
|   `-- context_composition_algebra.md       # NEW
|-- templates/
|   |-- decision_template.md
|   |-- component_template.md
|   |-- constraint_template.md
|   `-- context_unit_template.md
|-- prompts/
|   |-- MASTER_PROMPT.md
|   |-- MASTER_PROMPT_V2_LOCAL_ONLY.md
|   `-- context_prompt_styles.md
`-- README.md
```

## Usage for AI Agents

### Before Acting

1. Load relevant context segments from `core-concepts/`
2. Identify active goals from `registries/goals_registry.md`
3. Check invariants and constraints
4. Verify change alignment with long-term direction
5. Load context units from `Context/` when applicable

### After Acting

1. Update context only if intent or constraints changed
2. Preserve signal density
3. Avoid bloating memory
4. Record significant decisions in `registries/decision_history.md`
5. Capture new context using `protocols/context_capture_protocol.md`

## Core Principle

> Agents should never rebuild understanding. They should only refine it.

## Engineering docs (this repo)

If you want engineering-focused documentation (architecture, CLI reference, schemas, reproducibility), start at:

- `docs/README.md`

This folder enables agents to:

- Think less (compressed knowledge reduces computation)
- Recall faster (structured memory enables rapid retrieval)
- Act more accurately (context-aware decisions reduce errors)
- Build systems that compound (progress accumulates, never resets)

## Research Context

This folder is part of an experimental framework studying:

- Long-horizon agent reasoning
- Memory-augmented development
- Reduction of hallucinated changes
- Agent alignment with evolving systems
- Faster iteration through persistent understanding

---

This is the mental model of the project. Treat it as such.

---

## Learning Notes (Added)

### How this folder maps to the executable system

It helps to think of `agent-cognition-research/` as the “spec layer” that is enforced by tooling:

- **Core concepts** explain _what the primitives mean_ (context, goals, invariants, iterative memory).
- **Protocols** explain _how humans/agents should operate_ (capture, review, self-tracking).
- **Registries** are _machine-parsed control planes_ consumed by the CLI (`cad goal`, `cad inv`, `cad comp`, `cad dec`).
- **Templates** are human authoring aids that mirror schema fields.

If you want to see where a concept becomes “real”, trace it through:

```text
concept -> schema (src/*Schema.ts) -> store (src/*Store.ts) -> CLI (src/cli/*Commands.ts) -> tests (test/*.test.ts)
```

### A practical reading path (for first-week contributors)

1. Read `core-concepts/context_fundamentals.md` (defines what “context” means here).
2. Read `protocols/context_capture_protocol.md` (how to write/update memory artifacts).
3. Skim `registries/goals_registry.md` + `registries/invariants_registry.md` (what is currently “active control”).
4. Then read `docs/ARCHITECTURE.md` for the actual deterministic flows and constraints.

### Real-world example: “don’t re-derive; retrieve”

If youâ€™re about to implement a feature:

1. Pull a context package first:

```powershell
node dist/cli.js ctx package --task "Implement feature X" --format summary
```

2. Check active goals and invariants:

```powershell
node dist/cli.js goal list
node dist/cli.js inv list
node dist/cli.js check
```

3. Only then start editing code. If you discover a missing constraint or rationale, capture it via:

- a new context unit (`cad ctx add`),
- an invariant (`cad inv add`),
- or a decision entry (`cad dec add`).

### “Not documentation” nuance

This folder isnâ€™t “docs” in the sense of narrative onboarding, but it _is_ documentation in the sense of:
“the agreed-upon cognitive scaffolding that keeps long-horizon work coherent”.

If youâ€™re writing prose that must remain stable for users, prefer `docs/`.
If youâ€™re writing operational rules that must shape agent decisions, it likely belongs here (and should link to enforcement in code/tests).
