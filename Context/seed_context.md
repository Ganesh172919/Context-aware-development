# Seed Context

This file contains initial, explicitly sourced context units.
Only statements already present in the repository are included.

---

id: CTX-001

type: purpose

scope:
  level: system
  components: [repository]
  applies_to: [all_work]
  temporal: always

statement: |
  This repository is dedicated to researching and implementing
  context-aware development practices for AI agents.

rationale: |
  Establishes the primary purpose that guides all decisions.

source:
  origin: repository
  references:
    - README.md

evidence:
  kind: paraphrase
  details: |
    Root README describes the repository purpose as context-aware
    development research for AI agents.

validity:
  state: confirmed
  reviewed: 2026-02-05
  review_interval_days: 365

confidence: high

tags: [purpose, research, context-aware]

related: []

last_reviewed: 2026-02-05

---

id: CTX-002

type: principle

scope:
  level: system
  components: [agent-cognition-research]
  applies_to: [all_agent_actions]
  temporal: always

statement: |
  Agents should never rebuild understanding. They should only refine it.

rationale: |
  This principle defines the intended behavior for context-aware agents.

source:
  origin: repository
  references:
    - README.md
    - agent-cognition-research/README.md

evidence:
  kind: paraphrase
  details: |
    Both READMEs state this principle as a core rule.

validity:
  state: confirmed
  reviewed: 2026-02-05
  review_interval_days: 365

confidence: high

tags: [principle, continuity]

related: []

last_reviewed: 2026-02-05

---

id: CTX-003

type: definition

scope:
  level: system
  components: [context]
  applies_to: [context_storage, context_retrieval]
  temporal: always

statement: |
  Context is compressed, high-signal memory that allows an agent to
  reason correctly without re-deriving the system from scratch.

rationale: |
  Establishes the foundational definition used across all context work.

source:
  origin: repository
  references:
    - agent-cognition-research/core-concepts/context_fundamentals.md

evidence:
  kind: paraphrase
  details: |
    Context fundamentals defines context as compressed, high-signal memory.

validity:
  state: confirmed
  reviewed: 2026-02-05
  review_interval_days: 365

confidence: high

tags: [definition, context]

related: []

last_reviewed: 2026-02-05

---

id: CTX-004

type: decision

scope:
  level: system
  components: [documentation]
  applies_to: [all_documents]
  temporal: always

statement: |
  Use Markdown format for all context, registry, and research documents.

rationale: |
  Markdown is human-readable, version-controllable, and agent-parsable.

source:
  origin: repository
  references:
    - agent-cognition-research/registries/decision_history.md

evidence:
  kind: paraphrase
  details: |
    Decision DEC-002 specifies Markdown as the required format.

validity:
  state: confirmed
  reviewed: 2026-02-05
  review_interval_days: 365

confidence: high

tags: [format, documentation]

related: []

last_reviewed: 2026-02-05

---

id: CTX-005

type: decision

scope:
  level: system
  components: [agent-cognition-research]
  applies_to: [folder_structure]
  temporal: always

statement: |
  Organize content into core-concepts (what), protocols (how), and
  registries (tracking).

rationale: |
  Separation of concerns enables targeted loading and updates.

source:
  origin: repository
  references:
    - agent-cognition-research/registries/decision_history.md

evidence:
  kind: paraphrase
  details: |
    Decision DEC-003 defines the organization strategy.

validity:
  state: confirmed
  reviewed: 2026-02-05
  review_interval_days: 365

confidence: high

tags: [organization, structure]

related: []

last_reviewed: 2026-02-05

---

id: CTX-006

type: principle

scope:
  level: system
  components: [agent-cognition-research]
  applies_to: [all_documents]
  temporal: always

statement: |
  The agent-cognition-research folder is not documentation; it is
  agent cognition infrastructure.

rationale: |
  Frames the folder as a cognitive scaffold rather than narrative docs.

source:
  origin: repository
  references:
    - agent-cognition-research/README.md

evidence:
  kind: paraphrase
  details: |
    The README explicitly describes the folder as cognition infrastructure.

validity:
  state: confirmed
  reviewed: 2026-02-05
  review_interval_days: 365

confidence: high

tags: [principle, infrastructure]

related: []

last_reviewed: 2026-02-05
