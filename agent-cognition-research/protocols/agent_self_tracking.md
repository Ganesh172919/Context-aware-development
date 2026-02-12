# Agent Self-Tracking Framework

## Core Principle

> **Agents should never assume a blank slate. They must always reason from accumulated system state.**

Self-tracking enables agents to maintain awareness of:

- What exists
- What has been solved
- What assumptions were made
- What is stable vs experimental
- What is intentionally incomplete

---

## Self-Tracking Categories

### 1. Component Awareness

**Purpose**: Know what already exists before building

```
COMPONENT_TRACKING:

  BEFORE building/modifying:
    QUERY: "Does this component already exist?"
    QUERY: "What components are related to this?"
    QUERY: "What dependencies does this involve?"

  AFTER building/modifying:
    REGISTER: Component with metadata
    LINK: To related components
    TAG: With status (experimental/stable)
```

**Component States**:

```
COMPONENT_STATES:
  - proposed: Idea, not implemented
  - experimental: Implemented, not validated
  - stable: Validated, safe to depend on
  - deprecated: Marked for removal
  - removed: No longer exists
```

### 2. Problem-Solution Tracking

**Purpose**: Know what problems have been solved

```
PROBLEM_SOLUTION_TRACKING:

  WHEN encountering a problem:
    QUERY: "Has this problem been solved before?"
    IF solution_exists:
      EVALUATE: Is existing solution applicable?
      REUSE or ADAPT as appropriate
    ELSE:
      SOLVE problem
      REGISTER solution for future reference
```

**Solution Record Structure**:

```
SOLUTION_RECORD:
  problem_id: <unique identifier>
  problem_description: <what was wrong>
  solution_approach: <how it was fixed>
  solution_location: <where the fix lives>
  applicability_conditions: <when this solution applies>
  known_limitations: <when it doesn't work>
  creation_date: <when solved>
  last_used: <most recent application>
```

### 3. Assumption Tracking

**Purpose**: Know what assumptions underlie current system

```
ASSUMPTION_TRACKING:

  Types:
    - Environmental: Assumptions about runtime environment
    - Technical: Assumptions about technologies/dependencies
    - Business: Assumptions about requirements/priorities
    - Performance: Assumptions about load/scale/timing
    - User: Assumptions about user behavior

  Record Structure:
    assumption_id: <identifier>
    statement: <the assumption>
    type: <category>
    confidence: <how sure are we>
    validation_method: <how to verify>
    violation_impact: <what happens if wrong>
    dependencies: <what relies on this assumption>
```

**Assumption Lifecycle**:

```
ASSUMPTION_LIFECYCLE:
  created → validated/invalidated → stable/revised/removed
```

### 4. Stability Classification

**Purpose**: Know what is safe to depend on vs what might change

```
STABILITY_CLASSIFICATION:

  EXPERIMENTAL:
    - May change without notice
    - Not for production use
    - Limited testing
    - Subject to revision

  BETA:
    - Functionally complete
    - Testing in progress
    - May have edge case issues
    - Interface relatively stable

  STABLE:
    - Production ready
    - Well tested
    - Interface frozen
    - Changes require deprecation

  DEPRECATED:
    - Scheduled for removal
    - Migration path provided
    - Use alternatives
```

### 5. Intentional Incompleteness Tracking

**Purpose**: Know what is deliberately unfinished

```
INCOMPLETENESS_TRACKING:

  Types:
    - Deferred: Will be done later
    - Optional: May never be done
    - Blocked: Cannot be done yet
    - Minimal: Deliberately simple

  Record Structure:
    incomplete_id: <identifier>
    component: <what is incomplete>
    incompleteness_type: <category>
    reason: <why it's incomplete>
    completion_trigger: <when to complete>
    current_workaround: <how to function without>
    risks: <what could go wrong>
```

---

## Self-Tracking Operations

### Query Operations

```
QUERY_OPERATIONS:

  component_exists(name, type):
    RETURN component_registry.find(name, type)

  problem_solved(description):
    RETURN solution_registry.search(description)

  assumption_active(domain):
    RETURN assumption_registry.filter(domain, status=active)

  stability_level(component):
    RETURN component_registry.get(component).stability

  is_intentionally_incomplete(component):
    RETURN incompleteness_registry.contains(component)
```

### Update Operations

```
UPDATE_OPERATIONS:

  register_component(component, metadata):
    VALIDATE component not duplicate
    INSERT into component_registry
    LINK to related components

  register_solution(problem, solution):
    INSERT into solution_registry
    INDEX by problem characteristics

  register_assumption(assumption):
    INSERT into assumption_registry
    LINK to dependent components

  update_stability(component, new_level):
    VALIDATE transition is valid
    UPDATE component_registry
    NOTIFY dependent components

  mark_incomplete(component, reason, trigger):
    INSERT into incompleteness_registry
    TAG component as incomplete
```

### Verification Operations

```
VERIFICATION_OPERATIONS:

  verify_no_duplication(proposed_component):
    existing = component_registry.find_similar(proposed_component)
    RETURN existing.is_empty

  verify_assumptions_valid():
    FOR each assumption IN assumption_registry:
      IF assumption.validation_method.is_callable:
        result = assumption.validation_method()
        IF NOT result:
          ALERT: "Assumption {assumption.id} may be invalid"

  verify_stability_respected():
    FOR each dependency IN system_dependencies:
      IF dependency.target.stability < dependency.required_stability:
        ALERT: "Stability mismatch in {dependency}"
```

---

## Awareness Queries

### Pre-Build Awareness

Before building anything, agents should answer:

```
PRE_BUILD_CHECKLIST:
  □ Does this component already exist?
  □ Are there similar components I should know about?
  □ What problems has this area already solved?
  □ What assumptions apply to this area?
  □ What is the stability expectation for this?
  □ Is there intentional incompleteness I should preserve?
```

### Pre-Modify Awareness

Before modifying anything, agents should answer:

```
PRE_MODIFY_CHECKLIST:
  □ What is this component's current state?
  □ What depends on this component?
  □ What stability level must be maintained?
  □ What assumptions might this change affect?
  □ Are there solved problems this might re-break?
  □ Is this component intentionally in this state?
```

### Post-Action Awareness

After completing actions, agents should update:

```
POST_ACTION_CHECKLIST:
  □ Did I create new components to register?
  □ Did I solve problems to record?
  □ Did I introduce new assumptions to document?
  □ Did I change stability levels to update?
  □ Did I create intentional incompleteness to mark?
```

---

## Memory Persistence

### What to Persist

```
PERSISTENCE_PRIORITIES:

  ALWAYS persist:
    - Component registrations
    - Solution records
    - Validated assumptions
    - Stability classifications
    - Intentional incompleteness markers

  USUALLY persist:
    - Problem-solution mappings
    - Dependency links
    - Change history

  SOMETIMES persist:
    - Investigation notes
    - Alternative approaches considered
    - Performance observations

  NEVER persist:
    - Temporary debugging state
    - Session-specific cache
    - Derived/computable information
```

### Persistence Format

```
PERSISTENCE_FORMAT:

  Structure: Atomic units, not narratives
  Links: Explicit relationships, not implicit
  Updates: Replace, don't append indefinitely
  Compression: Remove redundancy regularly
```

---

## Failure Mode Prevention

### Blank Slate Fallacy

**Problem**: Agent acts as if system is new
**Prevention**: Mandatory registry check before creation

```
BLANK_SLATE_PREVENTION:
  IF agent.proposes_creation(component):
    REQUIRE component_exists(component) == false
    IF component_exists(component):
      HALT: "Component already exists"
```

### Redundant Solving

**Problem**: Agent re-solves solved problems
**Prevention**: Solution search before problem-solving

```
REDUNDANT_SOLVING_PREVENTION:
  IF agent.encounters_problem(problem):
    existing = problem_solved(problem)
    IF existing.is_applicable:
      USE existing.solution
```

### Assumption Amnesia

**Problem**: Agent forgets/ignores assumptions
**Prevention**: Assumption loading with context

```
ASSUMPTION_AMNESIA_PREVENTION:
  WHEN loading_context(area):
    ALSO load assumptions.for(area)
    VERIFY assumptions still valid
```

### Stability Violation

**Problem**: Agent depends on experimental components
**Prevention**: Stability check on dependency creation

```
STABILITY_VIOLATION_PREVENTION:
  IF agent.creates_dependency(stable_component, experimental_component):
    BLOCK: "Cannot depend stable on experimental"
```

---

## Integration with Other Systems

### With Component Registry

```
Self-tracking provides:
  - Existence queries
  - State queries
  - Dependency queries

Component Registry provides:
  - Authoritative component list
  - Relationship storage
  - Status tracking
```

### With Decision History

```
Self-tracking provides:
  - "What did we decide about X?"
  - "Why is X this way?"

Decision History provides:
  - Chronological decision record
  - Rationale storage
  - Context snapshots
```

### With Context System

```
Self-tracking provides:
  - System state awareness
  - Historical context

Context System provides:
  - Intent and purpose
  - Constraints and boundaries
```

---

## Metrics

### Tracking Coverage

```
tracking_coverage = tracked_components / total_components
TARGET: > 0.95
```

### Duplication Prevention

```
duplication_rate = duplicates_created / creation_attempts
TARGET: 0.0
```

### Assumption Currency

```
assumption_freshness = valid_assumptions / total_assumptions
TARGET: > 0.9
```

### Stability Respect

```
stability_violations = experimental_in_stable / total_dependencies
TARGET: 0.0
```

---

## Research Questions

1. What is the minimum tracking needed for effective agent memory?
2. How should tracking granularity scale with system complexity?
3. Can tracking be automated from code analysis?
4. What tracking failures correlate with agent errors?
5. How do agents learn to track effectively?

---

_Self-awareness is the foundation of improvement. Agents that don't track, regress._

---

## ContextOS Implementation Notes (This Repository)

### Learning Notes (Added)

Self-tracking is easiest to sustain when itâ€™s operationalized as a repeatable checklist, not an aspiration.

Practical habit:

1. Before acting, ask “what already exists?” (components/decisions/context).
2. After acting, ask “what will matter again?” (decisions/invariants/context updates).

If a task repeatedly causes the same misunderstandings, thatâ€™s a signal to add:

- a context unit (scoped fact),
- a decision record (why),
- or an invariant (must-not-break guardrail).

In this repo, “self-tracking” is supported by explicit registries + the `cad` CLI.

### Component awareness

```powershell
node dist/cli.js comp list
node dist/cli.js comp search "context-engine"
```

### Problem/decision awareness

```powershell
node dist/cli.js dec list
node dist/cli.js dec get DEC-004
```

### Context awareness

```powershell
node dist/cli.js ctx list
node dist/cli.js ctx search "retrieval"
node dist/cli.js ctx package --task "your task" --format summary
```

### Stability and drift signals

```powershell
node dist/cli.js metrics --json
node dist/cli.js check
```

These commands provide a practical “don’t assume blank slate” baseline before making changes.
