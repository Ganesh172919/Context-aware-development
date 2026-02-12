# Context Fundamentals for Agentic Systems

## Definition

**Context** = Compressed, high-signal memory that allows an agent to reason correctly without re-deriving the system from scratch.

Context is not facts alone. **Context is decision-shaping knowledge.**

## The Six Pillars of Context

### 1. System Purpose

**Question**: Why does this project exist?

```
PURPOSE_TEMPLATE:
  primary_reason: <core motivation>
  problem_solved: <specific problem addressed>
  value_created: <benefit to users/stakeholders>
  existence_justification: <why this vs alternatives>
```

**Cognitive Function**: Prevents scope drift and misaligned optimizations

### 2. Stable Invariants

**Question**: What must never break?

```
INVARIANT_TEMPLATE:
  invariant_id: <unique identifier>
  statement: <what must remain true>
  violation_consequence: <what breaks if violated>
  verification_method: <how to check>
  last_verified: <timestamp>
```

**Cognitive Function**: Constrains action space, prevents regressions

### 3. Architectural Intent

**Question**: Why is the system structured this way?

```
ARCHITECTURE_INTENT:
  pattern: <architectural pattern used>
  rationale: <why this pattern>
  alternatives_rejected: <what was not chosen>
  coupling_decisions: <what connects to what, and why>
  isolation_boundaries: <what must remain separate>
```

**Cognitive Function**: Prevents accidental architectural violations

### 4. Constraints

**Question**: What limits agent actions?

```
CONSTRAINT_CATEGORIES:
  technical:
    - <language/framework limitations>
    - <performance requirements>
    - <compatibility requirements>
  business:
    - <deadlines>
    - <resource limitations>
    - <stakeholder requirements>
  safety:
    - <security requirements>
    - <data handling rules>
    - <failure mode protections>
```

**Cognitive Function**: Bounds solution space to feasible options

### 5. Known Tradeoffs

**Question**: What was sacrificed and why?

```
TRADEOFF_TEMPLATE:
  decision: <what was chosen>
  alternative: <what was not chosen>
  gained: <benefit of choice>
  sacrificed: <cost of choice>
  reversibility: <can this be undone?>
  conditions_for_reversal: <when should this be reconsidered?>
```

**Cognitive Function**: Prevents re-litigation of decided issues

### 6. System Boundaries

**Question**: What is in-scope vs out-of-scope?

```
BOUNDARY_DEFINITION:
  in_scope:
    - <explicit inclusions>
  out_of_scope:
    - <explicit exclusions>
  boundary_rationale: <why these boundaries>
  boundary_flexibility: <how rigid are these?>
```

**Cognitive Function**: Prevents scope creep and over-engineering

---

## Context vs Information

| Aspect             | Information   | Context          |
| ------------------ | ------------- | ---------------- |
| Purpose            | Facts         | Decision support |
| Density            | Variable      | High signal      |
| Actionability      | Passive       | Active           |
| Temporal relevance | Point-in-time | Persistent       |
| Cognitive load     | Adds          | Reduces          |

## Context Quality Metrics

### Signal Density

```
signal_density = (decisions_enabled / words_used)
TARGET: Maximum decisions per minimum words
```

### Retrieval Efficiency

```
retrieval_efficiency = (relevant_context_found / total_retrieval_time)
TARGET: Right context, immediately
```

### Decision Accuracy

```
decision_accuracy = (correct_actions / total_actions)
MEASUREMENT: Track decisions made with/without context
```

---

## Context Decay and Maintenance

### Decay Patterns

1. **Obsolescence**: System evolves, context becomes incorrect
2. **Dilution**: New context added without removing old
3. **Fragmentation**: Context scattered across locations
4. **Abstraction drift**: High-level context disconnects from implementation

### Maintenance Protocols

1. **Periodic Review**: Scheduled context validation
2. **Change-triggered Update**: Context refresh on significant changes
3. **Compression Cycles**: Consolidate redundant context
4. **Relevance Pruning**: Remove context that no longer shapes decisions

---

## Context Loading Strategies

### Hierarchical Loading

```
Level 1: System purpose (always load)
Level 2: Active constraints (load for all decisions)
Level 3: Relevant invariants (load for affected areas)
Level 4: Specific tradeoffs (load for related decisions)
```

### Task-Based Loading

```
IF task = "add feature"
  LOAD: boundaries, constraints, architectural_intent
IF task = "fix bug"
  LOAD: invariants, tradeoffs, system_purpose
IF task = "refactor"
  LOAD: architectural_intent, coupling_decisions, invariants
```

---

## Anti-Patterns

### 1. Context Bloat

**Symptom**: Context grows without bound
**Cause**: Adding without pruning
**Solution**: Enforce context budgets per category

### 2. Context Staleness

**Symptom**: Context contradicts current system
**Cause**: Infrequent updates
**Solution**: Tie context updates to code changes

### 3. Context Fragmentation

**Symptom**: Related context in multiple locations
**Cause**: Ad-hoc context addition
**Solution**: Enforce single source of truth per topic

### 4. Context Overload

**Symptom**: Too much context to process
**Cause**: Poor signal/noise ratio
**Solution**: Ruthless compression and prioritization

---

## Research Questions

1. What is the minimum viable context for accurate agent decisions?
2. How does context granularity affect agent performance?
3. Can agents learn to generate their own context?
4. What context representations optimize retrieval?
5. How do different context types interact?

---

## Axioms

1. **Context reduces computation**: Good context means less reasoning needed
2. **Context enables consistency**: Decisions align when context is shared
3. **Context compounds**: Well-maintained context improves over time
4. **Context is selective**: Not all information is context
5. **Context shapes action**: Without context, agents act blindly

---

_Context is the difference between an agent that thinks and an agent that remembers._

---

## ContextOS Mapping (This Repository)

This repository implements the “context fundamentals” ideas as **schema-validated, version-controlled stores** plus CLI workflows.

### Where context lives

- **Context Units (machine-parsed YAML)**
  - `Context/seed_context.md` (multi-document YAML; Markdown preamble allowed before first `---`)
  - `Context/units/CTX-###.md` (single YAML doc per file)
- **Generated discovery index**
  - `Context/index.md` (generated; do not hand-edit)

### How context is validated

Context is treated like code: it is mechanically validated.

```powershell
# Validate schema + parsing across Context/
node dist/cli.js ctx validate

# Regenerate index (deterministic)
node dist/cli.js ctx index

# Full repo health gate: registries + context + indexes + iterations
node dist/cli.js check
```

If validation fails, the error messages include which file (and which YAML doc index, for multi-doc files) is invalid.

### How “context loading” becomes retrieval

The repo operationalizes loading strategies as `cad ctx package`:

```powershell
node dist/cli.js ctx package --task "Add a new invariant check" --format summary --layer 3 --budget 4000
```

Key properties that mirror the theory above:

- **Hierarchical/layered loading** is implemented as `--layer 1..4` selection logic.
- **Task-based loading** is implemented via token matching against unit fields (layer 3).
- **Minimal viable loading** is enforced by `--budget` (character budget over YAML size) and `--max-units`.

### Practical writing guidance (signal density)

High-signal context units in this repo tend to:

- make a single claim per unit (atomicity),
- clearly scope applicability (`scope.level`, `scope.components`, `scope.applies_to`),
- include explicit references in `source.references` (so claims are auditable),
- include concise rationale that explains _why the claim matters for decisions_.

Low-signal units to avoid:

- “everything and the kitchen sink” units that exceed typical budgets,
- vague principles with no scope or operational meaning,
- context that duplicates registry entries instead of linking to them.

### Edge cases to internalize early

- **YAML-only constraint:** files in `Context/units/` must remain YAML-only (no Markdown prose).
- **Preamble rule:** in `Context/seed_context.md`, prose must come before the first `---`.
- **`---` as delimiter:** any line that trims to `---` is treated as a document boundary.

See `docs/EDGE_CASES.md` for a full list.

### Exercises (recommended)

1. Pick any existing context unit under `Context/units/` and answer:
   - What decision does it enable?
   - What decision does it constrain?
   - How would retrieval find it (goal/component/task/related link)?
2. Write one new context unit that captures a real constraint you care about, then validate and index it:

```powershell
node dist/cli.js ctx add --from docs/examples/context-unit.yml
node dist/cli.js ctx index
node dist/cli.js check
```

---

## Learning Notes (Added)

### Real-world examples of the six pillars (in this repository)

Use these as concrete anchors when explaining the pillars to someone new:

- **System purpose**: `Context/seed_context.md` (purpose units) + root `README.md`
- **Stable invariants**: `agent-cognition-research/registries/invariants_registry.md` + `cad check`
- **Architectural intent**: `docs/ARCHITECTURE.md` + component registry (`cad comp ...`)
- **Constraints**: context units tagged as constraints + decision records documenting tradeoffs
- **Known tradeoffs**: decision history registry entries (`cad dec get ...`)
- **System boundaries**: `docs/ARCHITECTURE.md` “in scope / out of scope” and `docs/ROADMAP.md` risks

### Practical pitfall: confusing “context” with “documentation”

If a text would still be useful even if the system changed significantly, it is often documentation.
If a text is only useful because it changes a decision under current constraints, it is often context.

When in doubt:

- put the narrative explanation in `docs/`,
- and put the decision-shaping _atomic claim_ in `Context/` with a link to the narrative.
