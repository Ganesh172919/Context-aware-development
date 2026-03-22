---
doc_id: DOC-TRACEABILITY-README
owner: ContextOS Maintainers
audience:
  - researcher
  - engineer
  - stakeholder
status: active
last_verified: 2026-02-10
review_cycle_days: 30
source_of_truth: hybrid
depends_on:
  - docs/THEORY_TO_PRACTICE.md
  - docs/DOCS_GOVERNANCE.md
  - schemas/doc-traceability.schema.json
---

# Traceability Inputs and Outputs

Traceability artifacts link research concepts and metrics to operational ContextOS surfaces.

## Source Mapping Files

- `docs/traceability/theory-to-cad-map.yml`
- `docs/traceability/research-metrics-to-observables.yml`

Schema:

- `schemas/doc-traceability.schema.json`

## Generated Output

- `docs/traceability/TRACEABILITY_MATRIX.md`

Generate with:

```powershell
npm run docs:generate
```

## Coverage Validation

Traceability coverage check:

```powershell
node scripts/docs/check-traceability-coverage.mjs --threshold 0.95
```

Policy:

- advisory in sprint-a/sprint-b;
- blocking in sprint-c.

---

## Learning Notes (Added)

### When to update traceability mappings

Update mappings when:

- you introduce a new concept that should be "operationalized",
- you add a new metric or change how a metric is produced,
- you add a new CLI surface that corresponds to an existing concept,
- or you add a new governance gate that should be tracked as an observable.

### Practical hygiene tips

- Prefer links to stable entrypoints (docs, schema modules, CLI commands) rather than transient file paths.
- If you reference an artifact under `docs/eval/latest/`, ensure the workflow that generates it is documented so the reference remains reproducible.
- After editing mapping YAML, always regenerate the matrix and run the coverage check.
