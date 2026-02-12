# Seed Context

This file contains initial, explicitly sourced context units.
Only statements already present in the repository are included.

## How this file is parsed (important)

ContextOS treats `Context/seed_context.md` as a **multi-document YAML store**:
- everything before the first `---` is a human-readable Markdown preamble,
- each YAML document begins after a `---` marker,
- documents are separated by additional `---` markers.

Safe editing rules:
- You may freely edit this preamble section.
- Do **not** insert Markdown prose after the first `---` marker (it will be parsed as YAML and will break validation).
- Avoid using a line that is exactly `---` inside YAML text blocks, because it will be interpreted as a document boundary.

Validation workflow:

```powershell
node dist/cli.js ctx validate
node dist/cli.js ctx index
node dist/cli.js check
```

## Why seed context exists

Seed context is the “bootstrapping layer” for a repo:
- It captures **explicitly sourced** context derived from repository documents.
- It prevents early agent work from floating without a shared definition of purpose, principles, and constraints.
- It anchors new context units (`Context/units/CTX-###.md`) to an initial, reviewed baseline.

## Learning Notes (Added)

### When to add to seed context vs `Context/units/`

Prefer **seed context** when:

- the unit is foundational to understanding “what this repo is” (purpose/definitions),
- the claim is explicitly supported by existing repository documents,
- and it is likely to remain true for a long time (low decay).

Prefer **new standalone units** under `Context/units/` when:

- the claim is more specific (component-scoped, workflow-scoped),
- it is discovered during implementation and needs iterative refinement,
- or it is expected to evolve more frequently.

### Edge cases to avoid (parsing pitfalls)

- After the first `---`, everything must be YAML. If you need annotations, use YAML comments (`# ...`).
- Do not include a line that is exactly `---` inside YAML block scalars; it will split documents.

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
  Establishes repository purpose for prioritization, scope tradeoffs, and daily
  context decisions across tooling.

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
  Defines expected agent behavior: retain validated understanding and refine it
  incrementally during ongoing work.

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
  Sets a shared definition for high-signal memory, reasoning continuity, and
  reliable agent behavior over time.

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
  Markdown stays readable in reviews, stable in git, and deterministic for
  local parsing.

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

related: [CTX-006]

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
  Separation of concepts, protocols, and registries enables targeted updates
  and reliable context lookup.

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

related: [CTX-006]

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
  Treating this folder as cognition infrastructure preserves continuity,
  traceability, and durable agent memory.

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
