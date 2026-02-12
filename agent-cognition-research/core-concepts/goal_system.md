# Goal System Specification for Agentic Development

## Fundamental Definition

**Goals** are not static objectives. **Goals are control signals for agent behavior.**

Goals answer: "What should the agent optimize for right now?"

## Goal Hierarchy

### Primary Goal

The singular long-term objective that all other goals serve.

```
PRIMARY_GOAL_TEMPLATE:
  statement: <one sentence maximum>
  timeframe: <long-term horizon>
  success_state: <what does achievement look like?>
  measurement: <how do we know we're progressing?>
```

### Secondary Goals

Supporting objectives that enable the primary goal.

```
SECONDARY_GOAL_TEMPLATE:
  statement: <specific objective>
  relationship_to_primary: <how this serves primary>
  priority: <1-10 scale>
  dependencies: <what must happen first>
  conflicts: <potential tension with other goals>
```

### Operational Goals

Immediate, actionable targets.

```
OPERATIONAL_GOAL_TEMPLATE:
  statement: <specific, achievable target>
  timeframe: <short-term horizon>
  completion_criteria: <binary success check>
  rollback_condition: <when to abandon>
```

---

## Non-Goals (Explicit Exclusions)

**Non-goals are as important as goals.** They prevent wasted effort.

```
NON_GOAL_TEMPLATE:
  exclusion: <what we are NOT doing>
  rationale: <why this is excluded>
  reconsideration_trigger: <when might this become a goal>
```

### Categories of Non-Goals

1. **Scope Exclusions**: Features/capabilities explicitly out of scope
2. **Quality Tradeoffs**: Quality dimensions intentionally deprioritized
3. **Technical Boundaries**: Technologies/approaches not used
4. **User Segments**: Users explicitly not targeted
5. **Timeline Exclusions**: Things not for current phase

---

## Success Criteria Framework

### Quantitative Criteria

```
QUANTITATIVE_CRITERION:
  metric: <what to measure>
  baseline: <current value>
  target: <desired value>
  measurement_method: <how to measure>
  measurement_frequency: <how often>
```

### Qualitative Criteria

```
QUALITATIVE_CRITERION:
  dimension: <quality aspect>
  current_state: <description>
  target_state: <description>
  evaluation_method: <how to assess>
  evaluator: <who/what judges>
```

### Progress Indicators

```
PROGRESS_INDICATOR:
  leading: <early signals of success>
  lagging: <confirmation of success>
  negative: <warning signals>
```

---

## Failure Modes

### Definition

Failure modes are specific ways progress can regress or stall.

```
FAILURE_MODE_TEMPLATE:
  mode_id: <identifier>
  description: <what goes wrong>
  detection_signals: <how to notice>
  prevention_mechanisms: <how to avoid>
  recovery_actions: <how to fix>
  severity: <impact level>
```

### Common Failure Mode Categories

1. **Regression**: Previously working functionality breaks
2. **Stagnation**: Progress stops without completion
3. **Divergence**: System evolves away from goals
4. **Overfit**: Optimizing for metrics, missing intent
5. **Scope Explosion**: System grows beyond manageable bounds

---

## Priority Ordering

### Conflict Resolution Matrix

When goals conflict, use this priority order:

```
PRIORITY_HIERARCHY:
  1. Safety/Security (non-negotiable)
  2. Core functionality preservation
  3. Primary goal advancement
  4. User experience maintenance
  5. Performance targets
  6. Code quality standards
  7. Development velocity
  8. Nice-to-have improvements
```

### Conflict Resolution Protocol

```
WHEN goals_conflict:
  1. Identify conflicting goals
  2. Classify by priority hierarchy
  3. Evaluate impact of each resolution
  4. Choose resolution favoring higher priority
  5. Document decision and rationale
  6. Update affected goals if needed
```

---

## Agent Goal Queries

Agents must be able to answer these questions at any time:

### Alignment Questions

```
Q: What am I optimizing for right now?
A: Reference operational goals

Q: Why does this change matter?
A: Trace to secondary/primary goal

Q: Does this action move the system closer to its goal?
A: Evaluate against success criteria
```

### Constraint Questions

```
Q: What must I not break?
A: Reference failure modes

Q: What is out of scope?
A: Reference non-goals

Q: What takes priority?
A: Reference priority hierarchy
```

---

## Goal Evolution

### Goal States

```
GOAL_LIFECYCLE:
  proposed → active → achieved/abandoned/modified
```

### Evolution Triggers

```
MODIFICATION_TRIGGERS:
  - Primary goal change
  - Constraint discovery
  - Resource change
  - Stakeholder input
  - System learning
```

### Evolution Protocol

```
GOAL_MODIFICATION:
  1. Document current goal state
  2. Articulate modification rationale
  3. Assess impact on dependent goals
  4. Update all affected goals
  5. Verify consistency
  6. Record in decision history
```

---

## Goal Decomposition Strategies

### Vertical Decomposition

Break down by specificity:

```
Abstract Goal → Concrete Goal → Actionable Task
```

### Horizontal Decomposition

Break down by domain:

```
System Goal → Component Goals → Feature Goals
```

### Temporal Decomposition

Break down by timeline:

```
Long-term Goal → Medium-term Milestones → Short-term Sprints
```

---

## Goal Measurement Framework

### SMART-A Framework (Adapted for Agents)

```
S - Specific: Clear, unambiguous statement
M - Measurable: Quantifiable progress indicators
A - Achievable: Within system capabilities
R - Relevant: Connected to primary goal
T - Time-bound: Has defined timeline
A - Agent-parsable: Machine-readable format
```

### Goal Health Metrics

```
goal_clarity = (unambiguous_interpretations / possible_interpretations)
goal_achievability = (required_capabilities / available_capabilities)
goal_relevance = (direct_contribution_to_primary / total_effort)
goal_tracking = (measurements_taken / measurements_planned)
```

---

## Integration with Context

### Goal-Context Relationship

```
Context → Shapes how goals are pursued
Goals → Determine which context is relevant
```

### Loading Order

```
1. Load primary goal (always)
2. Load active secondary goals
3. Load relevant context for those goals
4. Load operational goals as needed
```

### Consistency Checks

```
CHECK: Does current action align with active goals?
CHECK: Does goal interpretation match loaded context?
CHECK: Are goal conflicts properly resolved?
```

---

## Research Questions

1. How do agents maintain goal consistency over long horizons?
2. What goal representations minimize misalignment?
3. How should agents handle emergent goals?
4. What is optimal goal granularity for agent performance?
5. How do goals interact with learned behaviors?

---

## Axioms

1. **Goals direct**: Without goals, agents wander
2. **Goals prioritize**: Explicit ordering prevents paralysis
3. **Goals measure**: What gets measured gets optimized
4. **Goals evolve**: Static goals become obsolete
5. **Goals align**: Shared goals enable coordination

---

_A goal without measurement is a wish. A goal without priority is a distraction._

---

## ContextOS Mapping (This Repository)

This repository implements goals as a **machine-validated hierarchy** stored in a registry that is both human-readable and tool-enforced.

### Storage format

Goals live in:

- `agent-cognition-research/registries/goals_registry.md`

The “current goals” list is a YAML code fence under the heading:

- `## Current Goals`

Because it is machine-parsed, that heading and the code fence language marker (` ```yaml `) are format-sensitive.
See `docs/EDGE_CASES.md` for pitfalls.

### Mechanical validation (invariants)

The CLI enforces several hierarchy invariants to make the goal system reliable:

- at least one `primary` goal exists,
- at most one `primary` goal may be `active`,
- `primary` goals must have `parent_goal: null`,
- non-primary goals must have a parent,
- cycles are rejected,
- secondary goals must reach a primary goal through the parent chain (INV-002 alignment rule).

Validate goals with:

```powershell
node dist/cli.js goal validate
```

### Goal↔context coupling in the MVP

This repo encodes explicit coupling via:

- `related_context: [CTX-###, ...]` on goals

That relationship is used directly by retrieval:

```powershell
node dist/cli.js ctx package --goal GOAL-001 --task "Work on goal alignment" --format summary
```

### Practical editing workflow

If you edit goals manually:

1. edit only within the YAML list under `## Current Goals`,
2. keep the YAML valid,
3. re-run validation and repo checks:

```powershell
node dist/cli.js goal validate
node dist/cli.js check
```

If you prefer a safer workflow, use draft YAML files and the CLI add/update commands (see `docs/examples/goal.yml`).

---

## Learning Notes (Added)

### Goal hygiene: what makes goals “actionable” for agents

In ContextOS, a goal is not only a statement; it is a control signal. Practically, that means a good goal:

- has clear scope (“what is in/out of this goal?”),
- has a stable priority relative to siblings,
- links to the context that enables it (`related_context`),
- and has an owner/status so it is clear whether it is active.

### Real-world workflow: detect drift between goals and context

If goals exist but arenâ€™t being used in retrieval, run:

```powershell
node dist/cli.js goal doctor --format text
```

Then either:

- add missing context links (preferred when context already exists), or
- create new context units that support the goal and link them back.

### Anti-patterns to avoid

- goals that are “aspirational” but not tied to any operational surface or evidence,
- goals that duplicate invariants (constraints belong as invariants/context, not as goals),
- goals that change frequently without recorded decisions (creates audit gaps and confuses long-horizon agents).

### Exercises (recommended)

1. Identify the active primary goal and its immediate children:

```powershell
node dist/cli.js goal list
```

2. For any goal you care about, make sure it has at least one `related_context` entry and that the CTX id exists locally.
3. If you change a goal’s priority or definition, record a corresponding decision explaining why (so the system remains auditable over time).
