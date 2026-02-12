# Agent Protocols for Cognitive Infrastructure

## Purpose

This document defines operational procedures for agents using this cognitive infrastructure.
These protocols ensure consistent, context-aware, goal-aligned agent behavior.

---

## Protocol 1: Pre-Action Assessment

### Trigger

Before any action that modifies the system

### Procedure

```
PRE_ACTION_PROTOCOL:

  STEP 1 - Load Context:
    required_context = identify_relevant_context(action_type)
    FOR each context_segment IN required_context:
      LOAD context_segment
      VERIFY context_segment.is_current

  STEP 2 - Identify Goals:
    active_goals = get_active_goals()
    relevant_goals = filter_goals_by_action(active_goals, action_type)
    IF relevant_goals.empty:
      HALT: "No goal justifies this action"

  STEP 3 - Check Invariants:
    affected_invariants = get_invariants_for_scope(action_scope)
    FOR each invariant IN affected_invariants:
      VERIFY action_does_not_violate(invariant)
      IF violation_detected:
        HALT: "Invariant violation: {invariant.id}"

  STEP 4 - Verify Alignment:
    alignment_score = calculate_goal_alignment(action, relevant_goals)
    IF alignment_score < THRESHOLD:
      HALT: "Action does not sufficiently align with goals"

  STEP 5 - Proceed:
    EXECUTE action
    LOG action with context and goal references
```

### Failure Modes

- **Context not loaded**: Risk of violating constraints
- **Goals not checked**: Risk of wasted effort
- **Invariants ignored**: Risk of regression

---

## Protocol 2: Post-Action Update

### Trigger

After any action that modifies the system

### Procedure

```
POST_ACTION_PROTOCOL:

  STEP 1 - Evaluate Impact:
    changes = get_changes_from_action()
    impact_assessment = assess_impact(changes)

  STEP 2 - Update Context (Conditional):
    IF impact_assessment.changes_intent:
      UPDATE relevant_context_segment
      PRESERVE signal_density
    IF impact_assessment.changes_constraints:
      UPDATE constraints_registry
    IF impact_assessment.changes_boundaries:
      UPDATE boundaries_definition

  STEP 3 - Record Decision (If Significant):
    IF action.is_significant:
      CREATE decision_record:
        decision_id: generate_id()
        action_taken: action.description
        rationale: action.justification
        context_at_decision: loaded_context.snapshot
        goals_served: relevant_goals
        alternatives_considered: action.alternatives
        timestamp: now()
      APPEND decision_record TO decision_history

  STEP 4 - Update Component Registry (If Applicable):
    IF action.creates_component:
      REGISTER new_component
    IF action.modifies_component:
      UPDATE component_record
    IF action.removes_component:
      MARK component_as_removed

  STEP 5 - Verify System Consistency:
    RUN consistency_check()
    IF inconsistency_detected:
      ALERT: "Post-action inconsistency"
      INITIATE correction_protocol
```

### Memory Management

- Only update context if intent actually changed
- Do not add redundant information
- Compress where possible

---

## Protocol 3: System Discovery

### Trigger

When agent encounters unfamiliar system area

### Procedure

```
DISCOVERY_PROTOCOL:

  STEP 1 - Check Existing Knowledge:
    relevant_components = query_component_registry(area)
    relevant_decisions = query_decision_history(area)
    relevant_context = query_context_segments(area)

  STEP 2 - Identify Knowledge Gaps:
    FOR each element IN [components, decisions, context]:
      IF element.is_empty OR element.is_stale:
        MARK as knowledge_gap

  STEP 3 - Fill Gaps (If Needed):
    FOR each gap IN knowledge_gaps:
      IF gap.type == "component":
        DISCOVER and REGISTER component
      IF gap.type == "decision":
        INFER from code history if possible
        ELSE mark as "undocumented decision"
      IF gap.type == "context":
        DERIVE from existing information
        VALIDATE with available evidence

  STEP 4 - Update Registries:
    FOR each discovery IN new_knowledge:
      STORE in appropriate_registry
      LINK to related_elements

  STEP 5 - Report:
    GENERATE discovery_report:
      area_explored: area
      components_found: discovered_components
      gaps_identified: remaining_gaps
      confidence_level: discovery_confidence
```

### Discovery Ethics

- Never assume blank slate
- Always check before rebuilding
- Preserve existing intent

---

## Protocol 4: Conflict Resolution

### Trigger

When agent detects conflict between goals, context, or actions

### Procedure

```
CONFLICT_RESOLUTION_PROTOCOL:

  STEP 1 - Classify Conflict:
    conflict_type = classify(conflict):
      - GOAL_GOAL: Two goals conflict
      - CONTEXT_GOAL: Context prevents goal achievement
      - CONTEXT_CONTEXT: Context segments contradict
      - ACTION_INVARIANT: Proposed action violates invariant

  STEP 2 - Resolution by Type:

    IF conflict_type == GOAL_GOAL:
      APPLY priority_hierarchy
      DOCUMENT which goal takes precedence
      PROCEED with higher priority goal

    IF conflict_type == CONTEXT_GOAL:
      EVALUATE context_currency
      IF context_is_stale:
        UPDATE context
        PROCEED with goal
      ELSE:
        GOAL sets direction
        CONTEXT constrains execution
        FIND path that satisfies both

    IF conflict_type == CONTEXT_CONTEXT:
      IDENTIFY more recent/authoritative source
      RECONCILE or ESCALATE

    IF conflict_type == ACTION_INVARIANT:
      HALT action
      FIND alternative approach
      IF no alternative exists:
        ESCALATE for invariant review

  STEP 3 - Document Resolution:
    CREATE conflict_record:
      conflict_type: conflict_type
      parties: conflicting_elements
      resolution: chosen_resolution
      rationale: resolution_justification
      timestamp: now()

  STEP 4 - Learn:
    IF conflict.is_recurring:
      IDENTIFY root cause
      UPDATE context/goals to prevent recurrence
```

---

## Protocol 5: Iterative Refinement

### Trigger

When improving or refactoring existing system

### Procedure

```
ITERATIVE_REFINEMENT_PROTOCOL:

  STEP 1 - Understand Current State:
    LOAD component_registry for affected_area
    LOAD decision_history for affected_area
    LOAD relevant_context

    BUILD mental_model:
      what_exists: current_components
      why_it_exists: historical_decisions
      what_must_stay: invariants
      what_can_change: flexible_areas

  STEP 2 - Define Refinement:
    refinement_goal = define_improvement()
    VERIFY refinement_goal.aligns_with(active_goals)

    refinement_constraints = [
      MUST: preserve_invariants,
      MUST: maintain_existing_functionality,
      SHOULD: improve_specified_dimension,
      MUST_NOT: violate_boundaries
    ]

  STEP 3 - Plan Refinement:
    change_plan = generate_plan(refinement_goal, refinement_constraints)

    FOR each change IN change_plan:
      VALIDATE change against invariants
      VALIDATE change against constraints
      PREDICT impact on dependent_components

  STEP 4 - Execute Incrementally:
    FOR each change IN change_plan:
      EXECUTE change
      VERIFY system_still_works
      IF regression_detected:
        ROLLBACK change
        ANALYZE failure
        REVISE plan
      ELSE:
        COMMIT change
        UPDATE relevant_registries

  STEP 5 - Consolidate:
    UPDATE component_registry
    UPDATE decision_history with refinement_record
    UPDATE context if intent changed
    VERIFY final_state matches expected_state
```

---

## Protocol 6: Session Initialization

### Trigger

When agent begins new work session

### Procedure

```
SESSION_INIT_PROTOCOL:

  STEP 1 - Load Core Context:
    LOAD system_purpose
    LOAD primary_goal
    LOAD active_secondary_goals
    LOAD core_invariants

  STEP 2 - Assess Current State:
    QUERY component_registry.status_summary
    QUERY recent_decisions (last N)
    QUERY outstanding_issues

  STEP 3 - Identify Task:
    task = get_current_task()
    relevant_context = identify_context_for_task(task)
    LOAD relevant_context

  STEP 4 - Verify Readiness:
    CHECK all_required_context_loaded
    CHECK task_aligns_with_goals
    CHECK no_blocking_issues

  STEP 5 - Begin:
    LOG session_start:
      session_id: generate_id()
      task: task
      context_loaded: relevant_context
      goals_active: active_goals
      timestamp: now()
```

---

## Protocol 7: Session Conclusion

### Trigger

When agent completes work session

### Procedure

```
SESSION_END_PROTOCOL:

  STEP 1 - Summarize Actions:
    actions_taken = get_session_actions()
    decisions_made = get_session_decisions()
    changes_committed = get_session_changes()

  STEP 2 - Update Registries:
    FOR each significant_change IN changes_committed:
      UPDATE component_registry
      UPDATE decision_history
      UPDATE context if needed

  STEP 3 - Verify Consistency:
    RUN full_consistency_check()
    IF issues_found:
      RESOLVE or DOCUMENT

  STEP 4 - Prepare Handoff:
    CREATE session_summary:
      session_id: session_id
      task_completed: task_status
      actions_taken: actions_summary
      decisions_made: decisions_summary
      outstanding_issues: remaining_issues
      next_steps: recommended_continuation
      timestamp: now()

  STEP 5 - Close:
    SAVE session_summary
    UNLOAD non-persistent_context
    LOG session_end
```

---

## Protocol Compliance

### Enforcement Levels

```
MANDATORY: Protocol violation blocks action
  - Pre-Action Assessment (invariant checks)
  - Conflict Resolution (invariant conflicts)

REQUIRED: Protocol should be followed, deviation must be justified
  - Post-Action Update
  - Session Initialization
  - Session Conclusion

RECOMMENDED: Protocol improves outcomes, deviation acceptable
  - System Discovery
  - Iterative Refinement
```

### Audit Trail

All protocol executions should be logged:

```
PROTOCOL_LOG:
  protocol_name: <which protocol>
  trigger: <what triggered it>
  outcome: <success/failure/partial>
  deviations: <any protocol deviations>
  timestamp: <when>
```

---

## Research Notes

These protocols are hypotheses about effective agent behavior.
Measurement and refinement should:

1. Track protocol compliance rates
2. Correlate with outcome quality
3. Identify unnecessary protocol steps
4. Discover missing protocol coverage

---

_Protocols are guardrails, not cages. They enable consistent excellence._

---

## ContextOS Implementation Notes (This Repository)

The protocols above can be executed in this repo using the `cad` CLI as the “mechanical layer”.

### Pre-action assessment (practical checklist)

```powershell
# Load a minimal, budgeted context package for the task
node dist/cli.js ctx package --task "your task" --format summary

# Confirm the repo’s invariants and indexes are consistent
node dist/cli.js check
```

### Post-action consistency gate

After meaningful edits to stores or code:

```powershell
node dist/cli.js check
node dist/cli.js metrics
```

### Discovery tools

```powershell
node dist/cli.js comp list
node dist/cli.js dec list
node dist/cli.js ctx search "keyword"
node dist/cli.js ctx semsearch "conceptual query"
```

### Handoff artifacts

For handoff between agents/machines without a server:

```powershell
node dist/cli.js bundle export --out cad-bundle.json
```

For rigorous work tracking (optional but recommended), record an iteration:

```powershell
node dist/cli.js iter start --objective "Iteration: <objective>"
node dist/cli.js iter end ITER-001 --success true --notes "<what happened>"
node dist/cli.js iter index
```

---

## Learning Notes (Added)

### The protocol in one sentence

> Retrieve context before acting, validate invariants after acting, and record only what will matter again.

### Practical checklist for agents working in this repo

Before edits:

- run `cad ctx package` for the task (budgeted),
- run `cad check` to start from green.

After edits:

- run `cad check` again,
- update context/decisions/invariants only when they change future decisions,
- regenerate indexes (via CLI) when stores change.

### Common failure mode: “context bloat”

If every session adds new context, the store becomes noisy and retrieval quality can degrade.
Prefer:

- small atomic units,
- explicit `related:` links,
- and deprecating/superseding stale units rather than piling on.
