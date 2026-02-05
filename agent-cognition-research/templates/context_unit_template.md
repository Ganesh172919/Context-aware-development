# Context Unit Template

## Usage

Use this template to store atomic context units in `Context/`.
Each unit must be decision-shaping, scoped, and traceable.

---

## Template

```yaml
# Context Unit

id: CTX-XXX

type: <purpose|constraint|invariant|decision|tradeoff|boundary|
       assumption|architecture_intent|process|definition|principle>

scope:
  level: <system|domain|module|component|detail>
  components:
    - <component name or id>
  applies_to:
    - <operation or behavior>
  temporal: <always|conditional|temporary>

statement: |
  <Atomic, decision-shaping statement>

rationale: |
  <Why this matters for decisions>

source:
  origin: <repository|empirical|external>
  references:
    - <path or reference id>

# Evidence should be brief and direct. Prefer paraphrase unless a short quote
# is critical and within quoting limits.

evidence:
  kind: <paraphrase|quote|experiment|test>
  details: |
    <What supports this statement>

validity:
  state: <confirmed|needs_confirmation|deprecated>
  reviewed: YYYY-MM-DD
  review_interval_days: <number>

confidence: <high|medium|low>

tags:
  - <tag1>
  - <tag2>

related:
  - <CTX-YYY>

last_reviewed: YYYY-MM-DD
```

---

## Good Example

```yaml
id: CTX-012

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
    Decision DEC-002 defines Markdown as the required format.

validity:
  state: confirmed
  reviewed: 2026-02-05
  review_interval_days: 365

confidence: high

tags: [format, documentation]

related: []

last_reviewed: 2026-02-05
```

## Bad Example (Too Broad and Unscoped)

```yaml
statement: |
  We chose Markdown and it works well for everything.
```

Problems:
- Missing scope, type, and rationale
- Non-atomic and vague
- No source attribution

---

## Field Notes

- Scope must be explicit. No scope = no context.
- One decision per unit. If multiple, split.
- Use `needs_confirmation` when the source is indirect.
- Review intervals should match domain change rates.

---

*Atomic, scoped, and sourced context enables accurate retrieval and reliable decisions.*
