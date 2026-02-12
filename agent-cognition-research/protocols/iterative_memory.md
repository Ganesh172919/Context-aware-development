# Iterative Development Memory

## Core Problem

Agents lack continuity across iterations. Each session risks:

- Forgetting what was done
- Repeating solved problems
- Breaking working solutions
- Losing architectural intent
- Drifting from original purpose

## Solution: Iterative Memory

Encode mechanisms for:

- Remembering previous iterations
- Understanding why changes were made
- Preserving intent across refactors
- Preventing "accidental rewrites"
- Enabling safe optimization

---

## The Iteration Model

### What is an Iteration?

```
ITERATION_DEFINITION:
  An iteration is a coherent unit of change that:
    - Has a clear objective
    - Produces measurable results
    - Can be reasoned about atomically
    - Has defined start and end states
```

### Iteration Lifecycle

```
ITERATION_LIFECYCLE:

  PLANNING:
    - Define iteration objective
    - Load relevant context
    - Identify affected components
    - Set success criteria

  EXECUTION:
    - Make changes incrementally
    - Validate at each step
    - Record significant decisions
    - Handle unexpected issues

  COMPLETION:
    - Verify success criteria met
    - Update all registries
    - Document what changed and why
    - Prepare for next iteration
```

---

## Memory Structures

### Iteration Record

```
ITERATION_RECORD:
  iteration_id: <unique identifier>
  objective: <what this iteration aimed to achieve>
  start_state:
    components: <list of component states before>
    context: <relevant context snapshot>
    constraints: <active constraints>
  changes:
    - change_id: <id>
      component: <what was changed>
      before: <state before>
      after: <state after>
      rationale: <why this change>
  end_state:
    components: <list of component states after>
    context: <any context updates>
  outcome:
    success: <boolean>
    success_criteria_met: <list of criteria with status>
    unexpected_results: <any surprises>
  timestamp: <when completed>
  duration: <how long it took>
```

### Change Chain

```
CHANGE_CHAIN:
  Purpose: Track how components evolved
  Structure:
    component_id → [
      { version: 1, state: <initial>, timestamp: <t1> },
      { version: 2, state: <changed>, timestamp: <t2>, rationale: <why> },
      { version: 3, state: <current>, timestamp: <t3>, rationale: <why> }
    ]
```

### Intent Preservation Record

```
INTENT_PRESERVATION:
  component: <component identifier>
  original_intent: <why this was created>
  current_intent: <why it exists now (may have evolved)>
  intent_changes: [
    { timestamp: <when>, old_intent: <was>, new_intent: <became>, reason: <why changed> }
  ]
  must_preserve: <aspects of intent that must remain>
```

---

## Memory Operations

### Remember Previous Iterations

```
REMEMBER_ITERATIONS:

  Query by component:
    get_iterations_affecting(component_id) → [Iteration]

  Query by time:
    get_iterations_since(timestamp) → [Iteration]

  Query by objective:
    search_iterations(objective_keywords) → [Iteration]

  Query recent:
    get_recent_iterations(n) → [Iteration]
```

### Understand Why Changes Were Made

```
UNDERSTAND_CHANGES:

  For a specific change:
    get_change_rationale(component, version) → Rationale

  For a component's evolution:
    get_change_history(component) → ChangeChain

  For an iteration:
    get_iteration_decisions(iteration_id) → [Decision]
```

### Preserve Intent Across Refactors

```
PRESERVE_INTENT:

  Before refactoring:
    original_intent = get_intent(component)
    must_preserve = original_intent.must_preserve

  During refactoring:
    FOR each change:
      VERIFY change respects must_preserve
      IF intent_changed:
        DOCUMENT intent_change with rationale

  After refactoring:
    VERIFY final_state.intent aligns with original OR
           final_state.intent_change is documented
```

### Prevent Accidental Rewrites

```
PREVENT_REWRITES:

  Detection:
    proposed_change = get_proposed_change()
    existing_solution = find_similar_component(proposed_change)
    IF existing_solution.exists:
      ALERT: "Similar component already exists: {existing_solution.id}"
      REQUIRE: Explicit acknowledgment to proceed

  Prevention:
    IF proposed_change.would_remove(working_functionality):
      BLOCK: "This would remove working functionality"
      REQUIRE: Explicit rationale for removal
```

### Enable Safe Optimization

```
SAFE_OPTIMIZATION:

  Before optimizing:
    original_behavior = capture_behavior(component)
    original_performance = capture_performance(component)
    invariants = get_invariants(component)

  During optimizing:
    make_optimization_change()
    VERIFY behavior_unchanged(original_behavior, current_behavior)
    VERIFY invariants_maintained(invariants)

  After optimizing:
    new_performance = capture_performance(component)
    IF new_performance < original_performance:
      ALERT: "Optimization made things worse"
      CONSIDER: rollback
    DOCUMENT: Performance change and cause
```

---

## Reconstruction Capability

The folder should allow an agent to reconstruct:

> "This is what the system looked like before,
> this is why it changed,
> and this is what must remain true."

### State Reconstruction

```
RECONSTRUCT_STATE:

  At a point in time:
    get_system_state(timestamp) → SystemState

  Before an iteration:
    get_state_before_iteration(iteration_id) → SystemState

  Component at version:
    get_component_version(component_id, version) → ComponentState
```

### Rationale Reconstruction

```
RECONSTRUCT_RATIONALE:

  Why does X exist?
    get_creation_rationale(component_id) → Rationale

  Why did X change to Y?
    get_change_rationale(component_id, from_version, to_version) → Rationale

  Why was approach A chosen over B?
    get_decision(decision_id) → Decision with alternatives
```

### Invariant Reconstruction

```
RECONSTRUCT_INVARIANTS:

  What must remain true for X?
    get_invariants(component_id) → [Invariant]

  What was true before that still matters?
    get_persistent_invariants(component_id) → [Invariant]

  What invariants were created by iteration Y?
    get_iteration_invariants(iteration_id) → [Invariant]
```

---

## Anti-Patterns

### 1. Memory Bloat

**Symptom**: Too much historical data to process
**Cause**: Recording everything without compression
**Solution**: Periodic compression and summarization

```
COMPRESSION_PROTOCOL:
  IF iteration_count > threshold:
    summarize_old_iterations()
    keep_only_significant_details()
    maintain_ability_to_reconstruct()
```

### 2. Orphaned History

**Symptom**: Historical records don't link to current state
**Cause**: Components changed without history update
**Solution**: Enforce history linkage

```
LINKAGE_ENFORCEMENT:
  ON component_change:
    REQUIRE: Link to previous state
    REQUIRE: Link to iteration that caused change
```

### 3. Intent Drift

**Symptom**: Current state serves different purpose than original
**Cause**: Incremental changes without intent review
**Solution**: Periodic intent validation

```
INTENT_VALIDATION:
  PERIODICALLY:
    FOR each component:
      current_function = analyze_current_function()
      recorded_intent = get_intent(component)
      IF mismatch(current_function, recorded_intent):
        ALERT: "Intent drift detected"
        REQUIRE: Intent update or implementation correction
```

### 4. History Rewriting

**Symptom**: Historical records don't match what actually happened
**Cause**: Retroactive "cleaning up" of history
**Solution**: Append-only history with amendments

```
HISTORY_INTEGRITY:
  RULE: Never delete or modify historical records
  RULE: To correct history, add amendment records
  RULE: Reconstructed states must match actual states
```

---

## Memory Efficiency

### What to Remember

```
MEMORY_PRIORITIES:

  ALWAYS remember:
    - Why components exist (intent)
    - Why significant changes were made (rationale)
    - What must remain true (invariants)
    - What was explicitly decided (decisions)

  USUALLY remember:
    - Component state at major milestones
    - Alternative approaches not taken
    - Problems encountered and solved

  SOMETIMES remember:
    - Intermediate states during iteration
    - Minor refactoring details
    - Performance observations

  RARELY remember:
    - Every code change
    - Debugging steps
    - Failed experiments (unless learning value)
```

### Compression Strategies

```
COMPRESSION_STRATEGIES:

  State compression:
    Store deltas, not full states
    Checkpoint periodically

  Rationale compression:
    Keep decisions, summarize deliberation
    Reference rather than duplicate

  Time-based compression:
    Recent history: Full detail
    Older history: Summarized
    Ancient history: Key facts only
```

---

## Integration Points

### With Iteration Planning

```
PLANNING_INTEGRATION:
  WHEN planning new iteration:
    LOAD relevant_previous_iterations
    IDENTIFY patterns (what worked, what didn't)
    AVOID repeating past mistakes
    BUILD on past successes
```

### With Debugging

```
DEBUGGING_INTEGRATION:
  WHEN debugging issue:
    QUERY when_was_this_last_working()
    QUERY what_changed_since_then()
    IDENTIFY likely_cause from changes
```

### With Refactoring

```
REFACTORING_INTEGRATION:
  WHEN refactoring:
    LOAD all_intent_records for affected area
    PRESERVE all_invariants
    MAINTAIN reconstruction_capability
```

---

## Research Questions

1. What is the optimal granularity for iteration records?
2. How do agents best learn from historical iterations?
3. What compression level preserves reconstruction ability?
4. How should intent evolution be tracked?
5. Can agents predict iteration outcomes from history?

---

## Axioms

1. **History informs future**: Past iterations guide current ones
2. **Intent transcends implementation**: Why matters more than how
3. **Reconstruction enables verification**: If you can't rebuild, you can't verify
4. **Compression is necessary**: Full history is too expensive
5. **Continuity requires memory**: Without memory, each session is a restart

---

_The best prediction of future success is understanding past success._

---

## ContextOS Implementation Notes (This Repository)

This repository includes a concrete “Iteration Memory” store and CLI:

- Store root: `Iterations/`
- Records: `Iterations/units/ITER-###.md` (one YAML document per iteration)
- Index: `Iterations/index.md` (generated; do not hand-edit)

### Recommended workflow

```powershell
# Start an iteration (creates a new record)
node dist/cli.js iter start --objective "Iteration: improve documentation and rigor"

# Work...

# End the iteration (finalize outcome)
node dist/cli.js iter end ITER-001 --success true --notes "Docs expanded; checks passing"

# Regenerate index and run full repo health gate
node dist/cli.js iter index
node dist/cli.js check
```

### Mechanical invariant enforced

The iteration store enforces:

- at most one `in_progress` iteration exists at a time.

This is intentional: it prevents ambiguous “current state” and makes long-horizon continuity reviewable.

### Reproducibility hooks

The iteration CLI can capture lightweight git metadata (HEAD + `git status --porcelain`) when available.
If subprocess execution is blocked or git is not installed, the store still works; git fields are simply omitted.

---

## Learning Notes (Added)

### What makes an iteration record “high leverage”

Iteration records compound value when they include:

- links to the goals served (so the work is interpretable),
- the decisions created (so rationale is preserved),
- and the context updated (so retrieval improves next time).

If an iteration is missing these links, future readers often canâ€™t tell whether it changed *understanding* or only *code*.

### Practical tip: record unexpected results

Unexpected results are often where the best learning is.
Examples worth recording:

- a retrieval tuning change improved one suite but regressed another,
- a docs gate uncovered a stale claim,
- an invariant check failed in a surprising way due to format sensitivity.

These become seeds for new invariants, eval cases, or protocol refinements.
