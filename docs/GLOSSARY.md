---
doc_id: DOC-GLOSSARY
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

# Glossary (ContextOS)

This glossary is intentionally pragmatic: it maps terms to how they are used in this repository.

---

## Core terms

**Context Unit**  
An atomic, schema-validated statement that shapes decisions. Stored as YAML under `Context/`.

**Context Store**  
The file-backed collection of context units (`Context/`) plus the generated index (`Context/index.md`).

**Goals Registry**  
The YAML-in-Markdown store of goals under `agent-cognition-research/registries/goals_registry.md`. Goals are hierarchical and validated.

**Decision History**  
The YAML-in-Markdown store under `agent-cognition-research/registries/decision_history.md` capturing rationale and alternatives.

**Invariant**  
A rule that must remain true. Some invariants are human-readable, others are mechanically checked by `cad check`.

**Component Registry**  
A living architecture map under `agent-cognition-research/registries/component_registry.md`, including dependencies and status.

**Iteration Memory**  
Time-bounded work records under `Iterations/` intended to preserve long-horizon continuity.

**Index Drift**  
A mismatch between a generated index file and its source store. Drift is detected by `cad check`.

**Context Package**  
A budgeted bundle of the most relevant context units for a given task/goal, produced by `cad ctx package`.

**Semantic-ish Search**  
Deterministic feature hashing + similarity search (no embedding model), implemented by `cad ctx semsearch`.

**Bundle**  
A portable JSON export/import artifact used to share store state across agents or machines without a server (`cad bundle export/import`).

---

## Learning Notes (Added)

### When to add a new glossary term

Add a term when:

- it appears in multiple docs and is easy to misunderstand,
- it has a precise meaning in this repo (not just general English),
- or the term is part of a schema/CLI contract (so it should be stable).

### A practical tip for keeping terms consistent

If a term corresponds to a schema field or CLI option, consider linking to:

- the schema module in `src/**/**Schema.ts`,
- and the CLI reference section in `docs/CLI_REFERENCE.md`.

That way the definition stays anchored to the executable system, not only prose.
