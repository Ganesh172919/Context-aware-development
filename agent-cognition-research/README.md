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
|   `-- goal_context_interaction.md
|-- protocols/
|   |-- agent_protocols.md
|   |-- agent_self_tracking.md
|   |-- iterative_memory.md
|   `-- context_capture_protocol.md
|-- registries/
|   |-- component_registry.md
|   |-- invariants_registry.md
|   |-- goals_registry.md
|   `-- decision_history.md
|-- research/
|   |-- research_agenda.md
|   |-- context_granularity.md
|   |-- context_storage_and_retrieval.md
|   `-- context_value_and_decay.md
|-- templates/
|   |-- decision_template.md
|   |-- component_template.md
|   |-- constraint_template.md
|   `-- context_unit_template.md
|-- prompts/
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
