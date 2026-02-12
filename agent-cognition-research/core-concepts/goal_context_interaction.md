# Goal-Context Interaction Framework

## Core Relationship

```
Context defines HOW to act
Goals define WHY to act
Both must be evaluated before any major decision
```

## Interaction Matrix

| Scenario    | Context State    | Goal State | Agent Action                                      |
| ----------- | ---------------- | ---------- | ------------------------------------------------- |
| Aligned     | Clear            | Clear      | Proceed confidently                               |
| Context gap | Missing          | Clear      | Gather context before acting                      |
| Goal gap    | Clear            | Missing    | Request goal clarification                        |
| Both gaps   | Missing          | Missing    | Full assessment needed                            |
| Conflict    | Contradicts goal | Clear      | Goals set direction, context constrains execution |

---

## The Decision Framework

### Pre-Decision Protocol

```
BEFORE_MAJOR_DECISION:
  1. LOAD relevant_context
  2. IDENTIFY active_goals
  3. CHECK context_goal_alignment
  4. IF conflict:
       - Goals take priority for DIRECTION
       - Context constrains EXECUTION
  5. PROCEED with decision
```

### Decision Validation

```
DECISION_VALIDATION:
  context_check:
    - Does this violate any invariants? → Block if yes
    - Does this respect constraints? → Block if no
    - Is this within system boundaries? → Block if no
  goal_check:
    - Does this advance primary goal? → Prefer if yes
    - Does this conflict with any goal? → Reassess if yes
    - Does this create new failure modes? → Mitigate if yes
```

---

## Conflict Resolution

### When Context and Goals Conflict

**Principle**: Goals define the destination, context defines the path.

```
CONFLICT_RESOLUTION:
  IF context_says_X AND goal_says_Y:
    1. Evaluate if context is outdated
    2. Evaluate if goal interpretation is correct
    3. IF both valid:
         - Goal determines WHAT to achieve
         - Context determines HOW to achieve it safely
    4. Document the conflict and resolution
```

### Resolution Examples

```
EXAMPLE_1:
  Goal: "Maximize performance"
  Context: "System must maintain backward compatibility"
  Resolution: Optimize within compatibility constraints

EXAMPLE_2:
  Goal: "Add feature X"
  Context: "Module Y is frozen for refactor"
  Resolution: Implement feature without modifying Y

EXAMPLE_3:
  Goal: "Reduce latency by 50%"
  Context: "Cannot add dependencies"
  Resolution: Achieve latency reduction with existing tools
```

---

## Information Flow

### Context → Goal Influence

Context shapes goal interpretation:

```
CONTEXT_SHAPES_GOALS:
  system_purpose → validates goal relevance
  constraints → bounds goal achievability
  tradeoffs → informs goal prioritization
  boundaries → limits goal scope
```

### Goal → Context Influence

Goals determine context relevance:

```
GOALS_FILTER_CONTEXT:
  active_goal → determines which context to load
  goal_priority → determines context importance
  goal_timeline → determines context urgency
```

---

## Synchronization Protocol

### Context-Goal Sync Check

```
SYNC_CHECK:
  frequency: before_major_decisions OR daily_minimum
  procedure:
    1. List all active goals
    2. For each goal, identify required context
    3. Verify context is current and complete
    4. Flag mismatches for resolution
    5. Update either context or goals as needed
```

### Drift Detection

```
DRIFT_INDICATORS:
  - Decisions consistently conflict with context
  - Goals seem unreachable given constraints
  - Context doesn't mention current goals
  - Actions don't clearly serve any goal
```

### Correction Protocol

```
DRIFT_CORRECTION:
  IF context_drift:
    - Review recent changes
    - Update context to match reality
    - Document what changed and why
  IF goal_drift:
    - Review goal hierarchy
    - Realign operational goals with primary
    - Prune orphaned goals
```

---

## Cognitive Load Management

### Minimal Viable Loading

```
LOADING_PRINCIPLE:
  Load minimum context required for current goal
  Not: Load all context always
```

### Layered Loading Strategy

```
LAYER_1 (Always): Primary goal + core invariants
LAYER_2 (Usually): Active secondary goals + relevant constraints
LAYER_3 (Sometimes): Specific context for current task
LAYER_4 (Rarely): Historical decisions + tradeoffs
```

### Unloading Protocol

```
UNLOAD_WHEN:
  - Task changes significantly
  - Context no longer relevant to active goals
  - Memory pressure requires pruning
```

---

## Emergent Behavior Handling

### When New Goals Emerge

```
EMERGENT_GOAL_PROTOCOL:
  1. Identify the emergent goal
  2. Evaluate fit with existing goal hierarchy
  3. IF compatible:
       - Add to appropriate level
       - Update relevant context
  4. IF incompatible:
       - Escalate for explicit resolution
       - Do not proceed until resolved
```

### When New Context Emerges

```
EMERGENT_CONTEXT_PROTOCOL:
  1. Identify the new information
  2. Classify: constraint, invariant, tradeoff, etc.
  3. Evaluate impact on active goals
  4. IF impacts goals:
       - Update goal achievability assessment
       - Adjust execution strategy
  5. Store in appropriate context location
```

---

## Quality Metrics

### Alignment Score

```
alignment_score = (
  goal_serving_actions / total_actions
) * (
  context_respecting_actions / total_actions
)

TARGET: > 0.9
```

### Conflict Rate

```
conflict_rate = conflicts_detected / decisions_made

TARGET: < 0.1
ALERT_THRESHOLD: > 0.2
```

### Resolution Efficiency

```
resolution_efficiency = conflicts_resolved / conflicts_detected

TARGET: 1.0
```

---

## Anti-Patterns

### 1. Context Blindness

**Symptom**: Agent ignores context, acts only on goals
**Result**: Constraint violations, regressions
**Fix**: Enforce context loading before decisions

### 2. Goal Blindness

**Symptom**: Agent follows context without goal alignment
**Result**: Aimless actions, no progress
**Fix**: Require goal justification for actions

### 3. Perpetual Conflict

**Symptom**: Constant context-goal conflicts
**Result**: Decision paralysis, inconsistency
**Fix**: Review and realign goal hierarchy

### 4. Stale Integration

**Symptom**: Context and goals out of sync
**Result**: Misaligned decisions
**Fix**: Implement regular sync checks

---

## Integration Patterns

### Pattern 1: Goal-Driven Context Retrieval

```
PROCESS:
  1. Receive task
  2. Identify relevant goal
  3. Query context by goal tags
  4. Act with goal + context
```

### Pattern 2: Context-Filtered Goal Selection

```
PROCESS:
  1. Load current constraints
  2. Filter goals by feasibility
  3. Select highest priority feasible goal
  4. Act on selected goal
```

### Pattern 3: Dual Validation

```
PROCESS:
  1. Generate candidate action
  2. Validate against goals (does it help?)
  3. Validate against context (is it safe?)
  4. Execute only if both pass
```

---

## Research Directions

1. **Optimal Coupling**: How tightly should goals and context be linked?
2. **Dynamic Weighting**: Should goal-context priority shift based on situation?
3. **Conflict Prediction**: Can conflicts be predicted and prevented?
4. **Automatic Alignment**: Can agents learn to keep goals and context synced?
5. **Representation**: What shared format optimizes goal-context interaction?

---

## Axioms

1. **Neither alone suffices**: Goals without context are dangerous; context without goals is inert
2. **Goals lead, context guards**: Direction from goals, safety from context
3. **Sync is survival**: Misaligned goal-context means misaligned action
4. **Conflict is signal**: Frequent conflicts indicate deeper problems
5. **Integration is continuous**: Not one-time, but ongoing

---

_Goals are the compass. Context is the terrain. Effective agents navigate both._

---

## ContextOS Mapping (This Repository)

This repository operationalizes the goal↔context interaction loop as:

- a **validated goals registry** (control signals), and
- a **validated context store** (decision-shaping constraints and intent),
  connected by explicit links (`related_context`).

### Where goals and context live

- Goals: `agent-cognition-research/registries/goals_registry.md`
  - field: `related_context: [CTX-###, ...]` links goals to context units
- Context units: `Context/` (YAML documents)

### How “goal-driven context retrieval” is implemented

`cad ctx package` is the practical implementation of “Goal-Driven Context Retrieval”:

```powershell
# Use active goals by default (recommended)
node dist/cli.js ctx package --task "Implement a new CLI command" --format summary

# Or explicitly anchor retrieval to one or more goals
node dist/cli.js ctx package --goal GOAL-001 --task "Ship MVP improvements" --format yaml
```

Important behaviors:

- If no `--goal` is provided, the tool selects **active** goals from the registry.
- The retrieval package includes `missing_context_ids` when a goal references context that isn’t present locally.
  - Treat this as a “broken link” signal: update the goal or add the missing context.

### Drift detection becomes a metric

The repo’s “sync check” can be approximated mechanically via:

```powershell
node dist/cli.js metrics
```

One explicit warning signal is:

- active goals missing `related_context` links (reported as `active_missing_related_context` in JSON metrics).

### Conflict resolution: make it auditable

When a goal suggests action that conflicts with a constraint or invariant:

1. Prefer invariants/constraints for **safety** (don’t violate them).
2. Preserve the goal as the **direction** (don’t lose intent).
3. Record the resolution in decision history so the reasoning compounds.

Relevant stores:

- Decisions: `agent-cognition-research/registries/decision_history.md`
- Invariants: `agent-cognition-research/registries/invariants_registry.md`

### Exercises (recommended)

1. Pick one active goal and list its linked context:

```powershell
node dist/cli.js goal get GOAL-001 --json
node dist/cli.js ctx get CTX-007
```

2. Run a package build anchored to that goal and compare formats:

```powershell
node dist/cli.js ctx package --goal GOAL-001 --task "Explain the architecture" --format summary
node dist/cli.js ctx package --goal GOAL-001 --task "Explain the architecture" --format yaml
```

3. If you find a mismatch (goal claims X; context says Y), write a decision record describing the resolution.

---

## Learning Notes (Added)

### A practical “drift” checklist

When goal/context drift shows up in real work, it usually looks like one of these:

- a goal is active but has no `related_context` (agents act “directionless”),
- context exists but is stale (agents act safely but incorrectly),
- context is correct but too broad (agents overload and miss key constraints),
- or goals conflict and the priority model isnâ€™t explicit.

Recommended response pattern:

1) run `cad goal doctor` (link integrity),
2) run `cad ctx review due` (staleness),
3) record a decision if the conflict is non-trivial (so itâ€™s auditable).

### Example: goal wants speed, invariant wants safety

If a goal pushes “ship faster” but an invariant requires “no drift in generated docs blocks”:

- keep the goal (direction),
- obey the invariant (safety),
- and add context that explains the constraint in a way retrieval will surface during similar tasks.
