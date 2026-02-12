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

_Atomic, scoped, and sourced context enables accurate retrieval and reliable decisions._

---

## Learning Notes (Added)

### How this template maps to enforcement (schema + CLI)

This template is guidance; the authoritative contract is enforced by:

- schema: `src/context-engine/contextUnitSchema.ts`
- validation: `cad ctx validate`
- indexing: `cad ctx index` (regenerates `Context/index.md`)

Recommended authoring loop:

```powershell
node dist/cli.js ctx add --from <your-draft.yml>
node dist/cli.js ctx validate
node dist/cli.js ctx index
node dist/cli.js check
```

### Field heuristics (practical)

- `statement`: write the claim as if it will be pasted into an agent prompt with no other context.
- `rationale`: answer “what decision gets better?” (not “why itâ€™s nice”).
- `scope.*`: make retrieval possible; broad scope causes overload.
- `source.references`: include stable paths/IDs so claims remain auditable.
- `related`: use this instead of repeating the same idea in multiple units.

### Splitting guidance (atomicity without losing meaning)

If a unit contains multiple “because” clauses, it often hides multiple claims. A practical split:

- one unit for “what we do” (policy/decision),
- one unit for “why” (tradeoff/constraint),

then link them via `related:`.

### Edge case: YAML-only storage

Remember that units under `Context/units/` are YAML-only even though they end with `.md`.
If you need human prose, use YAML comments (`# ...`) or put narrative in `docs/` and link to it via `source.references`.
