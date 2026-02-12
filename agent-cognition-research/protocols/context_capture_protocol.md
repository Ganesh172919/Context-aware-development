# Context Capture Protocol

## Purpose

Define when and how to capture context so agents store high-signal, non-redundant
knowledge that materially shapes decisions. This protocol complements existing
agent protocols and enforces context quality.

---

## Triggers (When to Capture)

Capture context when any of the following occur:

- A significant decision is made
- A constraint, invariant, or boundary changes
- A component is created, renamed, or deprecated
- A repeated failure indicates missing knowledge
- Drift is detected between actions and goals

Do not capture context when:

- The information is transient debugging state
- The information is easily derivable from code
- The information does not affect decisions

---

## Storage Location

Store atomic context units in `Context/` using the context unit template:

- Template: `agent-cognition-research/templates/context_unit_template.md`
- Index: `Context/index.md`

---

## Capture Procedure

```
CONTEXT_CAPTURE_PROTOCOL:

  STEP 1 - Identify the candidate
    candidate = observed_fact_or_decision
    IF candidate does not shape decisions:
      STOP (do not capture)

  STEP 2 - Classify
    type = {purpose, constraint, invariant, decision, tradeoff, boundary,
            assumption, architecture_intent, process, definition, principle}

  STEP 3 - Scope
    scope.level = system | domain | module | component | detail
    scope.components = [affected components]
    scope.applies_to = [affected operations]

  STEP 4 - Check for duplication
    existing = search_context(candidate.topic)
    IF existing is identical:
      STOP (duplicate)
    IF existing is similar:
      MERGE or LINK instead of creating a new unit

  STEP 5 - Create context unit
    Fill template fields:
      id, type, scope, statement, rationale, source, evidence,
      validity, confidence, tags, related, last_reviewed

  STEP 6 - Store
    Add to `Context/seed_context.md` or a domain-specific file
    Add entry to `Context/index.md`

  STEP 7 - Link
    If decision: link to `registries/decision_history.md`
    If component: link to `registries/component_registry.md`
    If invariant: link to `registries/invariants_registry.md`

  STEP 8 - Review
    Set review interval based on stability of the domain
```

---

## Mandatory Quality Checks

### 1) Signal Density

- Ensure the unit enables at least one concrete decision
- Remove explanatory fluff or narrative

### 2) Scope Clarity

- Scope level and component list must be explicit
- Temporal scope must be stated

### 3) Non-Redundancy

- No duplicate facts in other context units
- Prefer links instead of copies

### 4) Source Attribution

- Every unit must cite its origin
- Use repository paths when sourced from repo

---

## Update and Pruning Rules

### Update When

- The statement is no longer correct
- A decision is superseded
- A constraint changes

### Prune When

- The unit no longer influences decisions
- The unit is fully superseded by another unit
- The unit is outside current system boundaries

### Superseding Protocol

- Mark old unit as deprecated
- Create new unit with updated statement
- Link old -> new in `related` field

---

## Integration With Existing Protocols

- Pre-Action Assessment: load relevant context units
- Post-Action Update: capture new or updated context
- Conflict Resolution: consult context units for constraints and intent

---

## Minimal Compliance Checklist

Before storing a unit, verify:

- It changes a decision
- It is atomic and scoped
- It is non-duplicative
- It is traceable to a source
- It has a review interval

---

_If context does not shape decisions, it is not context._

---

## ContextOS Implementation Notes (This Repository)

This repo provides tooling that operationalizes the protocol steps above.

### “Store” step (use the CLI; avoid manual index edits)

In the protocol’s “Store” step, prefer:

```powershell
# Add a new context unit from a YAML draft file
node dist/cli.js ctx add --from docs/examples/context-unit.yml

# Regenerate the authoritative index
node dist/cli.js ctx index
```

Avoid manually editing `Context/index.md`:

- it is a generated artifact,
- `cad check` verifies it is up to date and will fail on drift.

### “Check for duplication” step (practical implementation)

Use store search before adding:

```powershell
node dist/cli.js ctx search "your topic"
node dist/cli.js ctx semsearch "your topic" --limit 10
```

If something already exists, prefer:

- adding a `related:` link, or
- updating an existing unit (if it is truly the same claim), rather than duplicating.

### “Superseding protocol” step (deprecate + replace)

This repo supports explicit deprecation:

```powershell
node dist/cli.js ctx deprecate CTX-123 --reason "Superseded by CTX-124" --reviewed 2026-02-07 --last-reviewed 2026-02-07
```

Then add the replacement unit and link the old/new via `related`.

### “Review” step (maintenance becomes measurable)

Use metrics to detect overdue review intervals:

```powershell
node dist/cli.js metrics
```

Treat “overdue context” like “failing tests”: it is a signal that the cognitive infrastructure needs maintenance.

---

## Learning Notes (Added)

### A simple decision tree: capture or don’t capture?

When deciding whether to add context, ask:

1. Will this statement change a future decision?
2. Will it still be true in a week/month? (if not, consider an iteration note instead)
3. Is it already represented elsewhere (goal/invariant/decision)?

If the answer to (1) is “no”, donâ€™t capture it in `Context/`.

### Writing evidence that ages well

Evidence is strongest when it points to stable artifacts:

- a decision ID (registry entry),
- a schema module (`src/*Schema.ts`),
- or a doc that has its own governance/review cycle.

Avoid evidence that depends on ephemeral state (terminal output without a saved artifact, “I saw it once” claims).
