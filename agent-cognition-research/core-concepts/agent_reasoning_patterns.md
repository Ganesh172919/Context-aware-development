# Agent Reasoning Patterns in Context-Aware Systems

## Purpose

This document catalogs the fundamental reasoning patterns that context-aware agents use to make decisions. Each pattern describes a structured cognitive operation that transforms context and goals into actions. Understanding these patterns enables:

- Selecting the right reasoning strategy for a given task
- Diagnosing when an agent is using the wrong pattern
- Composing patterns for complex multi-step reasoning
- Teaching agents to recognize when to switch patterns

---

## Core Principle

> Reasoning is not monolithic. Agents use distinct cognitive patterns depending on task type, context availability, and uncertainty level. Effective agents select and combine patterns dynamically.

---

## Pattern Catalog

### Pattern 1: Deductive Reasoning

```yaml
DEDUCTIVE_REASONING:
  definition: 'Derive specific conclusions from general rules and known facts'
  direction: 'General → Specific'
  certainty: 'Conclusions are guaranteed if premises are true'

  structure:
    premise_1: '<general rule from context>'
    premise_2: '<specific observation>'
    conclusion: '<necessary consequence>'

  example:
    premise_1: 'All API endpoints require JWT authentication (invariant INV-003)'
    premise_2: '/orders is an API endpoint'
    conclusion: '/orders requires JWT authentication'

  context_requirements:
    - General rules (invariants, constraints) must be loaded
    - Specific observations must be verified
    - Rules must be current (not stale)

  failure_modes:
    unsound_premise:
      description: 'General rule is incorrect or stale'
      detection: 'Conclusion contradicts observed behavior'
      mitigation: 'Verify premises via trust model before deducing'

    scope_error:
      description: 'Rule applied outside its scope'
      detection: 'Conclusion involves scope not covered by premise'
      mitigation: 'Check scope fields before applying rules'

    missing_exception:
      description: 'Rule has exceptions not captured in context'
      example: 'All endpoints require auth... except /health'
      mitigation: 'Load exception context alongside general rules'

  when_to_use:
    - Checking compliance with constraints
    - Verifying invariant preservation
    - Applying design rules to specific components

  when_NOT_to_use:
    - Task requires creative solutions
    - No general rules exist for the domain
    - Context is uncertain or unverified
```

### Pattern 2: Abductive Reasoning

```yaml
ABDUCTIVE_REASONING:
  definition: 'Infer the best explanation for an observed phenomenon'
  direction: 'Observation → Hypothesis → Explanation'
  certainty: 'Conclusions are probable, not guaranteed'

  structure:
    observation: '<something unexpected or requiring explanation>'
    candidate_hypotheses: ['<possible explanation 1>', '<possible explanation 2>']
    evidence_evaluation: '<which hypothesis best fits available evidence>'
    best_explanation: '<most probable hypothesis>'

  example:
    observation: 'Tests pass locally but fail in CI'
    hypotheses:
      - 'CI has different environment configuration'
      - 'CI uses different dependency versions'
      - 'Tests have timing-dependent behavior'
    evidence:
      - 'CI uses Node 18; local uses Node 20 (context CTX-042)'
      - 'package-lock.json is committed (rules out dep version diff)'
    best_explanation: 'Node version difference causes incompatibility'

  context_requirements:
    - System state observations (current behavior)
    - Historical context (has this happened before?)
    - Component registry (what exists, what changed recently)
    - Decision history (what decisions might explain current state)

  failure_modes:
    premature_commitment:
      description: 'Agent commits to first plausible hypothesis'
      mitigation: 'Generate at least 3 hypotheses before evaluating'

    confirmation_bias:
      description: 'Agent seeks only confirming evidence'
      mitigation: 'Explicitly search for disconfirming evidence'

    missing_hypothesis:
      description: 'True explanation not in candidate set'
      mitigation: "Include 'unknown cause' as explicit candidate"

  when_to_use:
    - Debugging unexpected behavior
    - Root cause analysis
    - Understanding why system is in current state

  when_NOT_to_use:
    - Clear deductive chain exists
    - Task is design (forward-looking, not explanatory)
    - No observations to explain
```

### Pattern 3: Analogical Reasoning

```yaml
ANALOGICAL_REASONING:
  definition: 'Transfer knowledge from a known solved problem to a new problem'
  direction: 'Known solution → Structural mapping → New solution'
  certainty: 'Conclusions are suggestive, not guaranteed'

  structure:
    source_domain: '<well-understood problem with known solution>'
    target_domain: '<new problem requiring solution>'
    structural_mapping: '<correspondences between source and target>'
    transferred_solution: '<adapted solution for target>'
    validation: '<verify transferred solution actually works>'

  example:
    source: 'Caching layer for database queries (COMP-007)'
    target: 'Caching layer for context retrieval'
    mapping:
      - 'DB queries ↔ context queries'
      - 'Query result ↔ context package'
      - 'Cache key = query hash ↔ cache key = task + goal fingerprint'
      - 'Invalidation on DB write ↔ invalidation on context mutation'
    transferred: 'Implement context cache with fingerprint-keyed entries'
    validation: 'Run retrieval benchmarks with and without cache'

  context_requirements:
    - Component registry (existing solutions to draw from)
    - Decision history (past approaches and outcomes)
    - Architectural patterns (known design patterns)

  failure_modes:
    surface_similarity:
      description: 'Problems look similar but differ in critical ways'
      mitigation: 'Map structural relationships, not surface features'

    over_transfer:
      description: "Transferring details that don't apply to new domain"
      mitigation: 'Validate each mapped element independently'

    stale_analogy:
      description: 'Source solution was since refactored or deprecated'
      mitigation: 'Verify source is current via component registry'

  when_to_use:
    - Similar problem was solved elsewhere in the system
    - Design patterns are applicable
    - Historical solutions exist for related problems

  when_NOT_to_use:
    - Problem is genuinely novel (no good analog exists)
    - Source solution had significant drawbacks
    - Domains differ in critical constraints
```

### Pattern 4: Counterfactual Reasoning

```yaml
COUNTERFACTUAL_REASONING:
  definition: 'Reason about what would happen under conditions that differ from reality'
  direction: 'Current state → Hypothetical change → Predicted consequences'
  certainty: 'Predictions depend on model accuracy'

  structure:
    actual_state: '<how things are>'
    counterfactual: '<what if X were different?>'
    causal_model: '<how X influences other aspects>'
    predicted_consequences: '<what would change>'
    confidence: '<how sure are we about this prediction>'

  example:
    actual: 'Context cache stores embeddings in memory'
    counterfactual: 'What if we persisted embeddings to disk?'
    causal_model:
      - 'Disk persistence → Slower individual reads (+5ms)'
      - 'Disk persistence → Eliminated recomputation on restart (-500ms)'
      - 'Disk persistence → Higher storage requirement (+50MB)'
    consequences:
      - 'Net latency improvement for warm restarts'
      - 'Worse cold-read performance for individual lookups'
      - 'Need disk cleanup lifecycle management'
    confidence: '0.75 (based on analogous caching decisions)'

  context_requirements:
    - Current system state (what to change from)
    - Causal relationships (how components interact)
    - Constraints (what limits the counterfactual)
    - Historical data (precedents for similar changes)

  failure_modes:
    incomplete_causal_model:
      description: 'Missing causal link leads to missed consequence'
      mitigation: 'Load component dependency graph before reasoning'

    linear_assumption:
      description: "Assuming effects scale linearly when they don't"
      mitigation: 'Check for threshold effects and non-linearities'

    unbounded_speculation:
      description: 'Reasoning about increasingly unlikely scenarios'
      mitigation: 'Limit counterfactual depth; assign confidence decay'

  when_to_use:
    - Evaluating tradeoffs before making decisions
    - Impact analysis for proposed changes
    - Risk assessment
    - 'What would break if we changed X?'

  when_NOT_to_use:
    - Causal model is unknown
    - Task requires execution, not analysis
    - Simpler reasoning pattern suffices
```

### Pattern 5: Constraint Satisfaction

```yaml
CONSTRAINT_SATISFACTION:
  definition: 'Find a solution that satisfies all active constraints simultaneously'
  direction: 'Constraints + Variables → Valid assignments'
  certainty: 'Solutions are guaranteed to be constraint-compliant'

  structure:
    variables: '<what needs to be determined>'
    constraints: '<rules that must be satisfied>'
    search_strategy: '<how to find valid assignments>'
    solution: '<assignment that satisfies all constraints>'

  example:
    variables:
      - 'Which database to use'
      - 'Which ORM layer'
      - 'Which hosting provider'
    constraints:
      - 'Must support ACID transactions (INV-007)'
      - 'Must work with TypeScript (constraint from tech stack)'
      - 'Must cost < $100/month (budget constraint)'
      - 'Must support JSON columns (feature requirement)'
    search:
      - 'Filter databases by ACID + JSON → PostgreSQL, MySQL 8'
      - 'Filter ORMs by TypeScript → Prisma, TypeORM, Drizzle'
      - 'Filter hosting by cost + database → Railway, Neon, PlanetScale'
    solution: 'PostgreSQL on Neon with Prisma ORM'

  context_requirements:
    - All active constraints (from invariants + decisions + policies)
    - Variable domains (what options exist)
    - Constraint priorities (if over-constrained, which to relax)

  failure_modes:
    over_constrained:
      description: 'No solution satisfies all constraints'
      mitigation: 'Relax lowest-priority constraints; record as tradeoff'

    under_constrained:
      description: 'Many solutions exist; no basis for choosing'
      mitigation: 'Add optimization criteria alongside constraints'

    hidden_constraint:
      description: "Constraint exists but wasn't loaded"
      mitigation: 'Comprehensive constraint retrieval before solving'

  when_to_use:
    - Technology selection decisions
    - Architecture design under constraints
    - Any decision with multiple explicit constraints

  when_NOT_to_use:
    - No clear constraints exist
    - Problem is open-ended creative design
    - Constraint set is too large to enumerate
```

### Pattern 6: Means-Ends Analysis

```yaml
MEANS_ENDS_ANALYSIS:
  definition: 'Reduce the difference between current state and goal state'
  direction: 'Current state → Goal state → Reduce largest difference first'
  certainty: 'Progress is measurable but optimality not guaranteed'

  structure:
    current_state: '<where things are now>'
    goal_state: '<where things should be>'
    differences: '<gaps between current and goal>'
    operators: '<actions that can reduce differences>'
    plan: '<ordered sequence of operators>'

  example:
    current: 'No test coverage for context cache module'
    goal: '>80% test coverage with regression tests'
    differences:
      - '0% → 80% coverage gap (largest)'
      - 'No test infrastructure for module'
      - 'No test fixtures for context stores'
    operators: 1. "Set up test file with testing framework imports"
      2. "Create fixture context stores (small, medium, large)"
      3. "Write unit tests for cache hit/miss/invalidation"
      4. "Write integration tests for cache lifecycle"
      5. "Add coverage gate to CI"
    plan: 'Execute operators 1→2→3→4→5 in sequence'

  context_requirements:
    - Current system state (accurate, not assumed)
    - Goal state (from goal registry)
    - Available operators (what actions are possible)
    - Operator preconditions (what must be true before each action)

  when_to_use:
    - Clear goal state exists
    - Problem can be decomposed into subgoals
    - Progress is measurable

  when_NOT_to_use:
    - Goal state is unclear
    - Operator effects are unpredictable
    - Problem requires insight, not reduction
```

---

## Pattern Selection Guide

```yaml
PATTERN_SELECTION:
  task_type_mapping:
    'Check compliance with rules':
      primary: deductive
      fallback: constraint_satisfaction

    'Debug unexpected behavior':
      primary: abductive
      fallback: counterfactual

    'Design new component':
      primary: analogical
      fallback: constraint_satisfaction

    'Evaluate proposed change':
      primary: counterfactual
      fallback: deductive

    'Implement toward a goal':
      primary: means_ends_analysis
      fallback: constraint_satisfaction

    'Choose between alternatives':
      primary: constraint_satisfaction
      fallback: counterfactual
```

### Composite Reasoning

Complex tasks often require chaining multiple patterns:

```
COMPOSITE_REASONING_EXAMPLE:
  task: "Add caching to context retrieval without breaking invariants"

  Step 1 (Analogical): "Find similar caching implementations in codebase"
  Step 2 (Deductive): "Verify caching approach respects all invariants"
  Step 3 (Counterfactual): "Predict impact on latency and memory"
  Step 4 (Constraint Satisfaction): "Ensure solution fits within constraints"
  Step 5 (Means-Ends): "Plan implementation steps to reach goal"
```

---

## Pattern Effectiveness Metrics

```yaml
PATTERN_METRICS:
  pattern_success_rate:
    formula: 'successful_outcomes_with_pattern / total_uses_of_pattern'
    per_task_type: true

  pattern_selection_accuracy:
    formula: 'optimal_pattern_selected / total_selections'

  composite_depth:
    formula: 'average_patterns_chained_per_task'
    insight: 'Higher depth suggests more complex reasoning'

  pattern_switch_rate:
    formula: 'mid_task_pattern_switches / total_tasks'
    insight: 'High rate may indicate poor initial selection'
```

---

## Research Questions

1. Can agents learn which reasoning pattern to apply from task characteristics?
2. What is the optimal depth for composite reasoning chains?
3. How does context quality affect pattern effectiveness differently across patterns?
4. Can novel reasoning patterns emerge from pattern composition?
5. How should metacognition monitor and adjust reasoning pattern selection?

---

## Connection to Existing Framework

This document extends:

- **Context fundamentals** → context as the substrate for all reasoning patterns
- **Goal system** → goals as inputs that determine pattern selection
- **Metacognition** → reasoning pattern monitoring and switching
- **Failure taxonomy** → reasoning pattern failures as a subset of cognitive failures
- **Benchmarking** → pattern effectiveness as a measurable benchmark dimension

---

_An agent that uses one reasoning pattern for every task is like a carpenter with only a hammer. Effective agents select from a toolkit._

---

## Advanced Engineering Notes

### Algorithmic Complexity of Pattern Selection

**Optimal pattern selection is NP-hard** in the general case. Given a set of patterns P, a task description t, and a reward function R(p, t), selecting p\* = argmax R(p, t) requires evaluating all patterns against the task — and the reward function itself requires executing the pattern (which is the entire task).

**Practical approximations** used in production systems:

| Pattern        | Time Complexity                                         | Space    | When It Dominates                           |
| -------------- | ------------------------------------------------------- | -------- | ------------------------------------------- |
| Deductive      | O(R × D) — R rules, D depth                             | O(R)     | Compliance checking, invariant verification |
| Abductive      | O(H × E) — H hypotheses, E evidence                     | O(H × E) | Debugging, root cause analysis              |
| Analogical     | O(S × M) — S sources, M mappings                        | O(S)     | Design using existing patterns              |
| Counterfactual | O(V × C) — V variables, C causal links                  | O(V²)    | Impact analysis, tradeoff evaluation        |
| CSP            | O(D^V × C) worst case; O(V × D²) with AC-3              | O(V × D) | Technology selection, multi-constraint      |
| Means-Ends     | O(B^d) — B branching, d depth; O(B^(d/2)) bidirectional | O(B^d)   | Implementation planning                     |

**Key observation**: Most software development CSPs are highly structured — technology stack constraints eliminate entire subtrees simultaneously, making practical complexity much lower than worst-case.

---

### Pattern Selection via Thompson Sampling (Bandit Optimization)

The Pattern Selection Guide uses static rules. A production system should employ **Thompson Sampling** for online learning:

```
Pattern Selection as Multi-Armed Bandit:
  Arms:   {deductive, abductive, analogical, counterfactual, csp, means_ends}
  Reward: task_success ∈ {0, 1}
  Prior:  Beta(α_i, β_i) per pattern i

Algorithm:
  1. For each pattern i, sample θ_i ~ Beta(α_i, β_i)
  2. Select i* = argmax_i θ_i
  3. Execute task with pattern i*
  4. Observe reward r
  5. Update: α_{i*} += r, β_{i*} += (1-r)

Regret bound: O(K × log(T)) over T tasks across K=6 patterns
  → After ~200 tasks, converges to near-optimal selection
```

**Per-task-type parametrization**: Maintain separate Beta priors per (task_type, pattern) pair. With 10 task types × 6 patterns = 60 distributions — manageable in YAML.

---

### Formal Metacognitive Monitors

```
Monitor 1: Pattern-Task Fit
  Signal:  confidence_in_fit ∈ [0,1]
  Trigger: if confidence < 0.4 → consider_switch()

Monitor 2: Progress Rate (Means-Ends specific)
  Signal:  progress_rate = Δ(goal_distance) / Δ(steps)
  Trigger: if progress_rate < threshold → switch_to_abductive()

Monitor 3: Contradiction Detector (Deductive specific)
  Signal:  has_contradiction = ∃(c₁, c₂: c₁ → ¬c₂)
  Trigger: if true → rethink_premises()

Monitor 4: Hypothesis Exhaustion (Abductive specific)
  Signal:  unexplained_fraction = |unexplained| / |total_evidence|
  Trigger: if > 0.3 → expand_hypothesis_space()

Monitor 5: Analogy Validity
  Signal:  mapping_validity = |valid_mappings| / |total_mappings|
  Trigger: if < 0.6 → abandon_analogy()
```

**State Machine for Pattern Switching**:

```
  [TASK RECEIVED]
       │
       ▼
  [PATTERN_SELECT] ──────── Thompson Sample ──────────┐
       │                                                │
       ▼                                                │ regret
  [EXECUTING_i]                                        │ signal
       ├─── monitor_fit() → LOW ───────────────────────┤
       ├─── monitor_progress() → STALLED ──────────────┤
       ├─── monitor_contradictions() → FOUND ──────────┤
       └─── monitor_completion() → SUCCESS ──▶ [RECORD]
                                               └──▶ update_beta_priors()
```

---

### Composite Reasoning: Communication Costs

When chaining patterns, the dominant cost shifts from computation to **context synchronization**:

```
Analogical → Deductive → Counterfactual → CSP → Means-Ends

Handoff Context Required:
  Analogical→Deductive:     Source solution + mapping rules
  Deductive→Counterfactual: Verified premises + constraints
  Counterfactual→CSP:       Predicted consequences + variable set
  CSP→Means-Ends:           Valid solution constraints + goal metrics

Overhead = Σ(context_units_per_handoff) × retrieval_latency

Practical bound: limit chains to depth ≤ 4 unless explicit
context bridging (preloaded cross-pattern packages) is implemented
```

---

### Distributed Agent Pattern Disagreement

When multiple agents apply different patterns to the same task:

```yaml
SCENARIO:
  Agent A (Planner, Means-Ends): recommends approach X
  Agent B (Validator, Deductive): determines X violates INV-005
  Agent C (Alternative, Analogical): suggests approach Y

RESOLUTION HIERARCHY: 1. Safety check (Deductive)        > FIRST — cannot proceed with violation
  2. Feasibility (CSP)               > SECOND — must satisfy all constraints
  3. Optimality (Means-Ends)         > THIRD — best path in feasible space
  4. Novelty (Analogical)            > FOURTH — only after correctness confirmed

RESOLUTION: Deductive flags INV-005 → CSP reframes problem → Means-Ends applied
  to constrained space → Analogical suggestion Y validated via CSP
```

---

### Real-World Failure Scenarios by Pattern

**Deductive: Premise Explosion** — In large codebases with 500+ invariants, loading all for deductive reasoning violates the context budget. The missed subset may contain the relevant invariant.
→ **Mitigation**: Hierarchical invariant loading scoped to affected component + direct dependencies.

**Abductive: Hypothesis Anchoring** — First plausible hypothesis gets anchored. Over 30 iterations, incorrect hypothesis becomes context unit → architectural assumption.
→ **Mitigation**: Enforce minimum 3 hypotheses + at least one falsification attempt before commitment.

**Counterfactual: Non-Linear Blindness** — Agents model effects as linear. In reality, a 10ms latency increase at p95 causes timeout cascades (super-additive).
→ **Mitigation**: Require explicit linearity assumption check. Load historical performance data before applying linear predictions.

**Analogical: Dead Analogy** — Source solution was refactored or deprecated since last checked. Agent transfers patterns from a no-longer-valid source.
→ **Mitigation**: Verify source is current via component registry before transfer. Check `validity.state` of source.

---

### System Design Deep Dive: Pattern-Aware Retrieval

Extend retrieval to serve **pattern-specific context packages**:

```
Pattern: DEDUCTIVE
  → Bias: invariants ×2, constraints ×1.5
  → Minimum: ALL applicable invariants loaded (cap bypass)

Pattern: ABDUCTIVE
  → Bias: decision_history ×2, component graph ×1.5
  → Budget: 40% diagnostics, 30% historical, 30% constraints

Pattern: ANALOGICAL
  → Bias: component_registry ×2, architectural patterns
  → Filter: exclude deprecated and superseded components

Pattern: CONSTRAINT_SATISFACTION
  → Bias: ALL constraint types (no constraint excluded if scoped)
  → MUST include: priority ordering context

Pattern: MEANS_ENDS
  → Bias: goal_registry ×2, success_criteria
  → Temporal: recency weight enabled (prefer recent units)
```

```typescript
// Implementation sketch
type ReasoningPattern =
  | 'deductive'
  | 'abductive'
  | 'analogical'
  | 'counterfactual'
  | 'constraint_satisfaction'
  | 'means_ends';

interface PatternWeightProfile {
  invariant_multiplier: number;
  decision_history_multiplier: number;
  component_multiplier: number;
  recency_weight_enabled: boolean;
  mandatory_types: ContextUnitType[];
}
```

---

### Research Extensions

**1. Formal Verification of Composite Chains**: Using model checking (SPIN / TLA+), verify composite chains cannot enter invalid states. Define state as (pattern, context, premises, constraints) → verify termination, reachability, and deadlock-freedom.

**2. Graph-Based Analogical Reasoning**: Represent source/target as code graphs (call graph, dependency graph) and use graph isomorphism (VF2, O(V²!)) to find structural mappings. Surfaces non-obvious structural similarities.

**3. Meta-Pattern — Reasoning About Reasoning**: A recursive meta-layer that takes patterns as inputs and selects which to apply. Requires maintaining uncertainty estimates over competence per task class — the Dunning-Kruger correction layer.

**4. Evolutionary Pattern Emergence**: Can novel patterns emerge from composing existing ones? If (Analogical + Counterfactual) is frequently chained with high success, reify it as a first-class pattern "Analogical Scenario Planning."

---

_The optimal reasoning strategy is not fixed — it is data-driven, task-sensitive, and continuously improving through a feedback loop that treats every completed task as a training signal._
