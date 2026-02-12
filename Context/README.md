# Context Folder

## Purpose

This folder stores high-signal, project-specific context units that shape
agent decisions. It is the live memory store for this repository.

Context units are atomic and scoped. They are not narrative documentation.

---

## Key Files

- `Context/index.md` (registry of context units)
- `Context/seed_context.md` (initial, sourced context units)
- `Context/units/` (one-file-per-unit context units)

Templates and protocols:
- `agent-cognition-research/templates/context_unit_template.md`
- `agent-cognition-research/protocols/context_capture_protocol.md`

CLI:
- `npm run cad -- ctx <command>` (list/get/search/semsearch/add/update/deprecate/validate/index/package)
- For `ctx package` flags (`--task`, `--format`, `--budget`), prefer `npx tsx src/cli.ts ...` or `node dist/cli.js ...` (see root README note). If using `npm run`, use an extra `--` before flags (e.g. `npm run cad -- ctx package -- --task "..." --format summary`).

Reference:
- `docs/SCHEMA_REFERENCE.md` (authoritative schema + storage rules)
- `docs/CLI_REFERENCE.md` (complete CLI reference)

---

## How to Add Context

1. Use the context unit template.
2. Ensure the statement is decision-shaping.
3. Include scope and source references.
4. Add the unit to `Context/index.md`.

### ContextOS tooling note (this repository)

In this repo, `Context/index.md` is a generated artifact:
- do not hand-edit it,
- regenerate it after changes via:

```powershell
node dist/cli.js ctx index
```

`cad check` will fail if the index drifts from the store.

---

## Review Cadence

- High-impact context: review on change
- Stable principles: review annually
- Operational constraints: review quarterly

---

## What Not to Store

- Debugging notes
- Narrative explanations
- Derivable facts that do not shape decisions

---

*If it does not change a decision, it does not belong here.*

---

## Learning Notes (Added)

### What belongs in a Context Unit (vs other stores)

Use this quick classifier when youâ€™re unsure where to record something:

- **Context Unit (`Context/`)**: a scoped, decision-shaping statement that will be re-used.
- **Decision (`decision_history.md`)**: “we chose X over Y because Z”, including alternatives and rationale.
- **Invariant (`invariants_registry.md`)**: “this must never break” plus a check/verification method.
- **Iteration (`Iterations/`)**: “what we did this time”, including objective/outcome and links to the above.

If you can answer “what future decision gets better if this is retrievable?”, itâ€™s usually a context unit.

### Anatomy of a high-signal unit (field-by-field intuition)

Context units are YAML documents (stored in `.md` files for editor ergonomics). A good unit tends to:

- make **one claim** (atomicity),
- be **discoverable** (tags + scope + related links),
- be **auditable** (source references + evidence),
- be **maintainable** (review cadence is explicit).

Example “shape” (illustrative only):

```yaml
id: CTX-123
type: constraint
scope:
  level: component
  components: [COMP-010]
  applies_to: [retrieval, indexing]
  temporal: always
statement: |
  Keep retrieval scoring deterministic (no remote embeddings).
rationale: |
  Determinism is required for reproducible evals and stable CI gating.
source:
  origin: repository
  references:
    - docs/REPRODUCIBILITY.md
validity:
  state: confirmed
  reviewed: 2026-02-12
  review_interval_days: 365
confidence: high
tags: [determinism, retrieval]
related: [CTX-007]
last_reviewed: 2026-02-12
```

### Real-world example: capturing a recurring “why”

Symptom: contributors keep hand-editing `Context/index.md` and getting failing checks.

What to capture:
- a **context unit** stating “indexes are generated and drift-checked” (scoped to context store/indexing),
- and/or an **invariant** that ensures indexes match generators (already enforced by `cad check`).

Workflow:

```powershell
# retrieve existing constraints
node dist/cli.js ctx package --task "Index drift rules" --format summary

# add new context only if it is genuinely missing
node dist/cli.js ctx add --from docs/examples/context-unit.yml
node dist/cli.js ctx validate
node dist/cli.js ctx index
node dist/cli.js check
```

### Practical edge cases (format-sensitive)

- **YAML-only rule**: files under `Context/units/` must remain YAML-only. If you need prose, add YAML comments (`# ...`)
  or put narrative in `docs/` and link to it via `source.references`.
- **`seed_context.md` preamble rule**: Markdown is allowed only before the first `---`.
- **Review dates**: `validity.reviewed` and `last_reviewed` both exist; treat `reviewed` as “formal review” and
  `last_reviewed` as “last touched/confirmed in practice” (use whatever convention the repo follows consistently).
- **Discoverability**: if a unit keeps being missed in retrieval, it often needs better `tags`, `related`, or tighter `scope`.

### Short exercise (practice atomicity)

Write two candidate units for the same topic, then choose the better one:

1) a single large “everything about retrieval” unit, and
2) two small units, linked via `related:`, one for strategy defaults and one for evaluation gates.

Validate that the smaller approach still retrieves well:

```powershell
node dist/cli.js ctx package --task "Tune retrieval ranking" --format summary --budget 2000
```
