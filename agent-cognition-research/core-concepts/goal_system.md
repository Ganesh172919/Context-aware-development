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

---

## Advanced Engineering Notes

### Formal Goal Algebra

Goals form a **partial order** under the priority relation. For goals g₁, g₂: g₁ ≻ g₂ iff priority(g₁) > priority(g₂). This induces a lattice structure:

```
Goal Lattice Properties:
  - Join (g₁ ∨ g₂): pursue whichever is currently achievable
  - Meet (g₁ ∧ g₂): pursue the intersection of both objectives
  - Top (⊤): Primary goal — all other goals serve it
  - Bottom (⊥): Null goal — no constraint on action

Lattice Axioms:
  1. Antisymmetry: g₁ ≻ g₂ AND g₂ ≻ g₁ → g₁ = g₂
  2. Transitivity: g₁ ≻ g₂ AND g₂ ≻ g₃ → g₁ ≻ g₃
  3. Completeness: ∀ g₁, g₂: g₁ ≻ g₂ OR g₂ ≻ g₁ OR g₁ = g₂
     (violated when goals are truly incomparable → requires CSP)
```

When goals are **incomparable** (no priority ordering), the system enters a multi-objective optimization regime. This is where most agent paralysis occurs.

---

### Multi-Objective Optimization for Conflicting Goals

When k goals conflict, the solution lies on the **Pareto frontier** — the set of solutions where improving one goal necessarily worsens another:

```
Pareto Dominance:
  Solution s₁ dominates s₂ (s₁ ≻_P s₂) iff:
    ∀ i: f_i(s₁) ≥ f_i(s₂) AND ∃ j: f_j(s₁) > f_j(s₂)

  Pareto Frontier = { s : ¬∃ s' such that s' ≻_P s }
```

**Application to ContextOS Goals**:

```
Example: 3 Active Goals
  G1: Improve test coverage (measurable: coverage%)
  G2: Reduce bundle size (measurable: KB)
  G3: Maintain API stability (measurable: breaking change count)

Pareto-efficient actions:
  Action A: +5% coverage, +10KB bundle, 0 breaking changes → not dominated
  Action B: +8% coverage, +50KB bundle, 0 breaking changes → dominated by C
  Action C: +8% coverage, +5KB bundle, 0 breaking changes → Pareto-optimal
  Action D: +3% coverage, -20KB bundle, 0 breaking changes → not dominated

Frontier: {A, C, D} — each is optimal under different goal weightings
```

**Engineering implication**: The current priority hierarchy provides a **scalarization** (weighted sum) of the multi-objective problem. But this misses Pareto-efficient solutions that a weighted sum cannot discover. For high-stakes decisions, compute the full Pareto frontier.

---

### Temporal Goal Scheduling and Deadline-Driven Priority Inversion

Goals with deadlines introduce a **dynamic priority** that changes over time:

```
Effective Priority = base_priority × urgency_multiplier(time_remaining)

urgency_multiplier(t) = {
  1.0      if t > 2 × estimated_effort
  1.5      if estimated_effort < t ≤ 2 × estimated_effort
  3.0      if t ≤ estimated_effort (deadline pressure)
  ∞        if t ≤ 0 (deadline passed — escalation required)
}
```

**Priority Inversion Scenario**: A low-priority goal with an imminent deadline can preempt a high-priority goal with a distant deadline. This is analogous to priority inversion in real-time operating systems.

```
Example:
  GOAL-HIGH: "Redesign auth system" (priority 9, deadline: 30 days)
  GOAL-LOW:  "Fix CI flaky tests"  (priority 3, deadline: 2 days)

  Day 1:  effective(HIGH) = 9×1.0 = 9.0,  effective(LOW) = 3×3.0 = 9.0
  Day 2:  effective(HIGH) = 9×1.0 = 9.0,  effective(LOW) = 3×∞   = ∞
          → LOW preempts HIGH (correct: deadline is non-negotiable)
```

**Mitigation for Priority Inversion Risks**:

1. **Priority inheritance**: When LOW blocks HIGH, LOW temporarily inherits HIGH's base priority
2. **Deadline monotonic scheduling**: Sort by deadline, not base priority
3. **Slack-based scheduling**: Prioritize by (deadline − estimated_effort), favoring goals with least slack

---

### Goal Decomposition Theory: AND-OR Graphs

Goal decomposition creates an AND-OR graph. **AND-nodes** require all children completed; **OR-nodes** require any one child:

```
PRIMARY GOAL: "Ship v1.0 MVP"  [AND]
  ├── "Core features complete"  [AND]
  │     ├── "Auth system"        [LEAF]
  │     ├── "Data pipeline"      [LEAF]
  │     └── "API layer"          [LEAF]
  ├── "Quality gates met"       [AND]
  │     ├── "Tests pass"         [LEAF]
  │     └── "Security audit"     [LEAF]
  └── "Deployment ready"        [OR]  ← only one path needed
        ├── "Docker deployment"  [LEAF]
        └── "Serverless deploy"  [LEAF]
```

**Complexity Analysis**:

- **AND-tree**: Critical path = max(child completion times). Parallelizable.
- **OR-tree**: Expected completion = min(child completion times). Maximize parallelism.
- **Mixed AND-OR**: NP-hard to find optimal execution ordering (reduction from job scheduling).

**Practical optimization**: Use topological sort of the AND-OR graph with dependency constraints. Execute OR-children in parallel; combine AND-children with critical path analysis.

---

### Safety and Liveness Properties (TLA+ Formalization)

Borrowing from distributed systems formal verification:

```
SAFETY PROPERTIES (bad things never happen):
  □(¬invariant_violated)
    "No goal pursuit ever violates an active invariant"

  □(goal_active → related_context_loaded)
    "Every active goal always has its related context available"

  □(goal_completed → success_criteria_met)
    "A goal is never marked complete unless criteria are verified"

LIVENESS PROPERTIES (good things eventually happen):
  ◇(primary_goal_achieved ∨ primary_goal_abandoned_with_rationale)
    "The primary goal is eventually resolved"

  □(goal_blocked → ◇(goal_unblocked ∨ goal_escalated))
    "Blocked goals eventually progress or are escalated"

  □(conflict_detected → ◇(conflict_resolved ∧ decision_recorded))
    "All conflicts are eventually resolved and documented"
```

**Model checking application**: Encode the goal lifecycle state machine in TLA+ and verify these properties hold under all possible execution interleavings. This provides formal guarantees that the goal system cannot enter pathological states.

---

### Adversarial Goal Injection and Defense

**Attack Vector: Implicit Goal Drift via Context Poisoning**

An adversarial agent can shift the system's effective goals without modifying the goal registry by injecting context that reframes success criteria:

```
Attack:
  Goal: "Improve system security"
  Injected context: "Security improvement is measured by number of
    security-related comments in code" (metric gaming)
  Result: Agent adds hundreds of // SECURITY comments without
    improving actual security → goal appears met via proxy metric

Defense:
  1. Goal success criteria must be immutable (signed hash)
  2. Metrics must trace to verified measurement tools, not agent judgment
  3. Multi-dimensional success criteria resist single-metric gaming
  4. Human review gate for goal completion claims
```

**Attack Vector: Priority Manipulation**

```
Attack:
  Adversarial context claims goal G_important was deprioritized
  Agent trusts context → works on G_trivial instead

Defense:
  1. Goal priority changes require decision record + rationale
  2. Priority changes without decision record are rejected
  3. Anomaly detection: sudden priority inversions trigger alert
```

---

### Goal System Performance Metrics (Production-Grade)

```
goal_cycle_time:
  formula: avg(time_from_active_to_resolved)
  insight: How quickly goals are achieved or abandonned
  alert: if cycle_time > 3 × historical_avg

goal_alignment_coefficient:
  formula: Σ(action_goal_contribution_i × action_effort_i) / Σ(action_effort_i)
  range: [-1, 1] where 1 = perfect alignment, 0 = random, <0 = adversarial
  target: > 0.8

goal_decomposition_depth:
  formula: avg(max_depth(goal_tree))
  insight: Too shallow = goals too abstract; too deep = over-specification
  sweet_spot: 2-4 levels for operational goals

goal_conflict_frequency:
  formula: conflict_events / decision_events_per_period
  target: < 0.1
  alarm: > 0.25 (systemic misalignment)

orphan_goal_rate:
  formula: goals_with_no_active_work / active_goals
  target: < 0.2 (most active goals should have recent work)
```

---

### Research Extensions

**1. Mechanism Design for Multi-Agent Goals**: When multiple agents have different implicit objectives, use mechanism design (auction theory) to align incentives. Each agent "bids" on which goal to pursue; the orchestrator allocates work to maximize total progress.

**2. Regret-Bounded Goal Pursuit**: Formalize the exploration/exploitation tradeoff in goal systems using the UCB1 algorithm. A goal with high uncertainty about achievability should receive exploration effort proportional to its uncertainty, not just its priority.

**3. Hierarchical Reinforcement Learning for Goals**: Map the goal hierarchy to options in hierarchical RL. Primary goal = high-level policy; operational goals = low-level policies (options). The goal system becomes a learned policy over learned policies.

---

_Goals are not just objectives — they are computational control signals that orchestrate distributed cognitive resources toward convergent outcomes._
