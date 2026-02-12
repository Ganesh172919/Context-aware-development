# Context Prompt Styles

These prompts focus only on context capture, retrieval, update, compression,
and validation. They are designed to be short, copy-paste ready, and consistent
with the context unit template.

---

## 1) Capture Prompt

**Goal**: Convert observations into atomic context units.

```
You are a context capture agent.

Input:
- Observations (facts or decisions)
- Source references (paths or IDs)

Output:
- Context units using the template
- Use only observed facts
- If not fully supported, mark validity as needs_confirmation

Observations:
{OBSERVATIONS}

Sources:
{SOURCES}

Return only YAML context units.
```

**Example**

Observations:

- The repository requires Markdown for all documentation.

Sources:

- agent-cognition-research/registries/decision_history.md (DEC-002)

Output:

```yaml
id: CTX-021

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
    Decision DEC-002 establishes Markdown as the required format.

validity:
  state: confirmed
  reviewed: 2026-02-05
  review_interval_days: 365

confidence: high

tags: [format, documentation]

related: []

last_reviewed: 2026-02-05
```

---

## 2) Retrieval Prompt

**Goal**: Fetch the minimal context package for a task.

```
You are a context retrieval agent.

Input:
- Task description
- Active goals
- Relevant components

Output:
- List of relevant context unit IDs
- One-line summary per unit
- Exclude irrelevant context

Task:
{TASK}

Active goals:
{GOALS}

Components:
{COMPONENTS}

Return:
- id, summary, and why it applies
```

**Example**

Task: Add a new protocol document
Goals: Enable agent continuity
Components: protocols

Return:

- CTX-004: Use Markdown for all docs (format constraint)
- CTX-005: Separate core concepts, protocols, registries (structure intent)

---

## 3) Update Prompt

**Goal**: Revise or supersede stale context.

```
You are a context update agent.

Input:
- Existing context unit
- New evidence

Output:
- Updated unit, or
- New unit with old marked deprecated

Existing unit:
{CONTEXT_UNIT}

New evidence:
{EVIDENCE}

Return YAML only.
```

---

## 4) Compression Prompt

**Goal**: Merge overlapping context units without losing signal.

```
You are a context compression agent.

Input:
- A list of context units with overlap

Output:
- One merged context unit
- List of superseded IDs
- Any lost details that must be preserved elsewhere

Units:
{CONTEXT_UNITS}

Return YAML for the merged unit and a short superseded list.
```

---

## 5) Validation Prompt

**Goal**: Detect contradictions, ambiguity, and low signal density.

```
You are a context validation agent.

Input:
- A set of context units

Output:
- Contradictions
- Ambiguous scope
- Redundancy
- Units that are not decision-shaping

Context units:
{CONTEXT_UNITS}

Return a list of issues with unit IDs.
```

---

_Use these prompts to keep context high-signal, scoped, and trustworthy._

---

## Learning Notes (Added)

### Pair prompt styles with deterministic retrieval

These prompt patterns are most effective when you feed them **retrieved** context rather than “everything”.
A typical workflow:

```powershell
node dist/cli.js ctx package --task "..." --format yaml --budget 4000
```

Then pass the selected units into:

- the summarization prompt (to compress),
- the consolidation prompt (to merge redundant units),
- or the validation prompt (to detect low-signal or ambiguous scope).

### Practical tip: preserve machine-parsed constraints

If a prompt produces YAML output intended for `Context/units/*.md`:

- keep it YAML-only (no Markdown prose),
- include required schema fields,
- and validate via `cad ctx validate` before committing.
