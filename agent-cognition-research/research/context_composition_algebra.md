# Context Composition Algebra

## Purpose

Context units are composed into packages for agent consumption. The composition rules — how units combine, conflict, override, and constrain each other — are currently informal. This document formalizes context composition as an algebraic structure, enabling:

- Predictable composition behavior
- Formal reasoning about package completeness
- Optimization of retrieval and packaging
- Conflict detection as a computable property

---

## Motivation

Informal composition leads to:

- **Accidental conflicts**: Union of two valid packages produces conflicting guidance
- **Silent incompleteness**: Package seems sufficient but is missing a dependency
- **Unpredictable ordering**: Changing composition order changes the result
- **No optimality guarantee**: No formal criterion for "best possible package"

A formal algebra provides the precision needed for reliable, machine-verified context packaging.

---

## Foundational Definitions

### Context Unit (Atom)

The indivisible element of context composition.

```
CU = (id, scope, type, statement, trust, related, supersedes)

Where:
  id ∈ Identifiers     (unique context unit identifier)
  scope ∈ Scopes        (where this applies)
  type ∈ Types          (constraint | invariant | decision | tradeoff | boundary | intent)
  statement ∈ Strings   (the actual claim)
  trust ∈ [0, 1]        (trust score)
  related ⊆ Identifiers (related context units)
  supersedes ⊆ Identifiers (context units this replaces)
```

### Context Package (Composite)

An ordered set of context units composed for a specific task.

```
P = [CU_1, CU_2, ..., CU_n] with constraints:
  - ∀ i,j: scope(CU_i) ∩ scope(CU_j) ≠ ∅ → compatible(CU_i, CU_j)
  - ∀ i: trust(CU_i) ≥ trust_threshold
  - |P| ≤ budget
```

### Context Store (Universe)

The complete set of all context units.

```
S = {CU_1, CU_2, ..., CU_N} (the full store)
```

---

## Algebraic Operations

### Union (⊔)

Combine two packages, including all units from both.

```
P₁ ⊔ P₂ = {cu : cu ∈ P₁ ∨ cu ∈ P₂}

Properties:
  Commutative: P₁ ⊔ P₂ = P₂ ⊔ P₁
  Associative: (P₁ ⊔ P₂) ⊔ P₃ = P₁ ⊔ (P₂ ⊔ P₃)
  Identity: P ⊔ ∅ = P
  Idempotent: P ⊔ P = P

Conflict resolution:
  IF ∃ cu_a ∈ P₁, cu_b ∈ P₂ where conflicts(cu_a, cu_b):
    Apply conflict_resolution(cu_a, cu_b) → {cu_resolved}
    Result = (P₁ ⊔ P₂) \ {cu_a, cu_b} ∪ {cu_resolved}
```

### Intersection (⊓)

Keep only units present in both packages.

```
P₁ ⊓ P₂ = {cu : cu ∈ P₁ ∧ cu ∈ P₂}

Properties:
  Commutative: P₁ ⊓ P₂ = P₂ ⊓ P₁
  Associative: (P₁ ⊓ P₂) ⊓ P₃ = P₁ ⊓ (P₂ ⊓ P₃)
  Identity: P ⊓ S = P (S = full store)
  Idempotent: P ⊓ P = P

Use case: Finding shared context between two tasks
```

### Difference (∖)

Remove units in one package from another.

```
P₁ ∖ P₂ = {cu : cu ∈ P₁ ∧ cu ∉ P₂}

Properties:
  NOT commutative: P₁ ∖ P₂ ≠ P₂ ∖ P₁ (generally)
  P ∖ ∅ = P
  P ∖ P = ∅

Use case: Identifying unique context for a specific task
```

### Override (▷)

Compose packages where P₂ takes precedence over P₁ on conflicts.

```
P₁ ▷ P₂ = (P₁ ∖ conflicts_with(P₂)) ⊔ P₂

Properties:
  NOT commutative: P₁ ▷ P₂ ≠ P₂ ▷ P₁
  Associative: (P₁ ▷ P₂) ▷ P₃ = P₁ ▷ (P₂ ▷ P₃)
  Identity: P ▷ ∅ = P; ∅ ▷ P = P

Use case: Applying newer context over older without losing non-conflicting units
```

### Supersession (⊳)

Apply the `supersedes` relation: if CU_new supersedes CU_old, CU_old is removed.

```
supersede(P) = P \ {cu : ∃ cu' ∈ P where cu'.supersedes ∋ cu.id}

Properties:
  Idempotent: supersede(supersede(P)) = supersede(P)
  Monotonic removal: |supersede(P)| ≤ |P|

Use case: Automatic cleanup of outdated context
```

---

## Conflict Detection and Resolution

### Conflict Definition

Two context units conflict when they provide contradictory guidance within overlapping scope.

```
conflicts(cu_a, cu_b) =
  scope_overlap(cu_a, cu_b)
  ∧ type_compatible(cu_a, cu_b)
  ∧ statement_contradicts(cu_a, cu_b)

Where:
  scope_overlap: scopes share at least one applicable domain
  type_compatible: same type or conflicting types (e.g., constraint vs decision)
  statement_contradicts: statements cannot both be true simultaneously
```

### Conflict Types

```yaml
CONFLICT_TYPES:
  direct_contradiction:
    description: "Two units make opposite claims about the same property"
    example:
      cu_a: "API timeout is 30 seconds" (scope: api_layer)
      cu_b: "API timeout is 60 seconds" (scope: api_layer)
    resolution: "Latest timestamp wins; record as decision"

  constraint_violation:
    description: "A decision violates an active constraint"
    example:
      cu_a: "type: constraint; No external dependencies" (scope: system)
      cu_b: "type: decision; Use Redis for caching" (scope: caching)
    resolution: "Constraint takes precedence; escalate decision for review"

  scope_subsumption:
    description: "Broad context contradicts specific context"
    example:
      cu_a: "All endpoints require auth" (scope: system)
      cu_b: "Health endpoint is unauthenticated" (scope: health_check)
    resolution: "Specific scope takes precedence within its domain"

  temporal_conflict:
    description: "Context was true at one time but not another"
    example:
      cu_a: "Database is PostgreSQL 14" (captured: 2025-01-01)
      cu_b: "Database is PostgreSQL 16" (captured: 2026-01-01)
    resolution: "Latest verified timestamp wins"

  priority_conflict:
    description: "Two valid constraints cannot both be satisfied"
    example:
      cu_a: "Response time < 100ms" (priority: high)
      cu_b: "Full audit logging on every request" (priority: high)
    resolution: "Invoke priority hierarchy; record tradeoff"
```

### Formal Resolution Rules

```
resolve(cu_a, cu_b) =
  CASE conflict_type OF
    direct_contradiction:
      IF trust(cu_a) > trust(cu_b) + ε → keep cu_a
      IF trust(cu_b) > trust(cu_a) + ε → keep cu_b
      IF |trust(cu_a) - trust(cu_b)| ≤ ε → most_recent(cu_a, cu_b)

    constraint_violation:
      keep cu_constraint, flag cu_decision for review

    scope_subsumption:
      keep both; narrow-scope unit takes precedence in its domain

    temporal_conflict:
      keep latest verified; archive older with supersession link

    priority_conflict:
      invoke priority hierarchy → keep higher priority
      IF equal priority → escalate to human decision
```

---

## Package Completeness

### Completeness Definition

A context package is **complete** for a task if it contains all context units necessary for correct decision-making.

```
complete(P, task) ↔ ∀ cu ∈ required(task): cu ∈ P ∨ superseded_by(cu, P)

Where:
  required(task) = set of context units needed for correct decisions on task
```

### Completeness Levels

```yaml
COMPLETENESS_LEVELS:
  sufficient:
    definition: 'Package contains enough context to avoid constraint violations'
    formal: '∀ invariant ∈ active_invariants: ∃ cu ∈ P covers invariant'
    test: 'No invariant violation when agent acts on package alone'

  adequate:
    definition: 'Package enables correct decisions for the specific task'
    formal: '∀ cu ∈ required(task): cu ∈ P'
    test: 'Agent makes correct decisions using package'

  comprehensive:
    definition: 'Package includes all relevant context including tradeoffs'
    formal: 'adequate(P, task) ∧ ∀ cu related to required(task): cu ∈ P'
    test: 'Agent can explain tradeoffs and alternatives, not just answer correctly'
```

### Completeness Checking Algorithm

```
check_completeness(P, task):
  required = compute_required(task)  // From goal + scope + task type
  present = {cu.id : cu ∈ P}

  missing = required \ present

  IF missing = ∅:
    RETURN complete
  ELSE:
    // Check if missing units are superseded
    superseded = {cu : cu ∈ missing ∧ ∃ cu' ∈ P where cu'.supersedes ∋ cu}
    truly_missing = missing \ superseded

    IF truly_missing = ∅:
      RETURN complete (via supersession)
    ELSE:
      RETURN incomplete(truly_missing)
```

### Dependency Closure

```
closure(P) = P ⊔ {cu : cu ∈ S ∧ ∃ cu' ∈ P where cu.id ∈ cu'.related}

Properties:
  P ⊆ closure(P)
  closure(closure(P)) = closure(P)  (idempotent)

Use case: Expand a minimal package to include all related context for safety
```

---

## Cost Models

### Composition Cost

```
cost(P) = Σ(retrieval_cost(cu) + process_cost(cu)) for cu ∈ P

Where:
  retrieval_cost(cu) = base_lookup_time + size(cu) × transfer_rate
  process_cost(cu) = tokens(cu) × processing_time_per_token
```

### Marginal Value

```
marginal_value(cu, P) = value(P ⊔ {cu}) - value(P)

Where value(P) = expected_decision_accuracy(P) - cost(P)

Interpretation:
  marginal_value > 0: Adding cu improves the package
  marginal_value ≤ 0: Adding cu is waste (noise or redundancy)
```

### Optimal Package Selection

```
optimal_package(task, budget) =
  argmax_P {value(P) : P ⊆ S, cost(P) ≤ budget, complete(P, task)}

This is NP-hard in general (variant of knapsack).
Practical approximation: greedy selection by marginal_value/cost ratio.

GREEDY_SELECTION:
  P = ∅
  candidates = S filtered by scope(task) and type relevance
  WHILE cost(P) < budget AND candidates ≠ ∅:
    cu* = argmax_cu (marginal_value(cu, P) / cost(cu))
    IF marginal_value(cu*, P) > 0:
      P = P ⊔ {cu*}
      candidates = candidates \ {cu*}
    ELSE:
      BREAK
  RETURN P
```

---

## Lattice Theory Connection

### Context as a Partial Order

Context units form a partial order under the "more specific than" relation:

```
cu_a ≤ cu_b ↔ scope(cu_a) ⊇ scope(cu_b)
  (cu_a is more general; cu_b is more specific)

This forms a lattice where:
  meet(cu_a, cu_b) = most specific common generalization
  join(cu_a, cu_b) = most general common specialization
```

### Package Lattice

Packages ordered by information content:

```
P₁ ≤ P₂ ↔ P₁ ⊆ P₂ (P₂ is at least as informative)

Bottom: ∅ (empty package — no context)
Top: S (full store — all context)

The lattice of packages is isomorphic to 2^S (power set of store)
```

### Practical Implications of Lattice Structure

```yaml
LATTICE_IMPLICATIONS:
  minimum_sufficient_package:
    definition: 'Smallest package that is complete for the task'
    lattice_property: 'Greatest lower bound of all complete packages'
    computation: 'Find minimal subset of required(task) with dependency closure'

  maximum_useful_package:
    definition: 'Largest package where every unit has positive marginal value'
    lattice_property: 'A specific element in the lattice, not necessarily top'
    computation: 'Greedy add from minimum sufficient until marginal value ≤ 0'

  conflict_free_sublattice:
    definition: 'Set of all packages with no internal conflicts'
    lattice_property: 'Sublattice of the full package lattice'
    use: 'Restrict composition to this sublattice for guaranteed consistency'
```

---

## Composition Laws

### Verified Properties

```
LAW 1 (Union Commutativity):
  P₁ ⊔ P₂ = P₂ ⊔ P₁

LAW 2 (Union Associativity):
  (P₁ ⊔ P₂) ⊔ P₃ = P₁ ⊔ (P₂ ⊔ P₃)

LAW 3 (Supersession Idempotence):
  supersede(supersede(P)) = supersede(P)

LAW 4 (Completeness Monotonicity):
  complete(P, task) ∧ P ⊆ P' → complete(P', task)
  (adding units never breaks completeness, assuming no conflicts)

LAW 5 (Override Associativity):
  (P₁ ▷ P₂) ▷ P₃ = P₁ ▷ (P₂ ▷ P₃)
  (consistent with "latest priority" semantics)

LAW 6 (Conflict Monotonicity):
  conflicts_in(P) ⊆ conflicts_in(P ⊔ {cu})
  (adding units can only introduce new conflicts, not resolve existing ones)
  Corollary: conflict resolution must be explicit, never implicit
```

### Properties That Do NOT Hold

```
ANTI-LAW 1 (Override NOT Commutative):
  P₁ ▷ P₂ ≠ P₂ ▷ P₁ (order of precedence matters)

ANTI-LAW 2 (Completeness NOT Preserved Under Difference):
  complete(P, task) does NOT imply complete(P ∖ {cu}, task)
  (removing any unit may break completeness)

ANTI-LAW 3 (Value NOT Additive):
  value(P₁ ⊔ P₂) ≠ value(P₁) + value(P₂)
  (context interactions mean the whole is not the sum of parts)
```

---

## Practical Application

### Using the Algebra in `cad ctx package`

```
PACKAGE_COMPUTATION_WITH_ALGEBRA:
  1. Compute required(task) from goal + scope analysis
  2. Retrieve candidate set from index (pre-filter by scope)
  3. Build initial package via greedy selection
  4. Apply supersede() to remove outdated units
  5. Check for conflicts; apply resolve() if found
  6. Verify completeness: check_completeness(P, task)
  7. If incomplete: compute closure(P) and re-check budget
  8. Output final package with composition metadata
```

### Composition Audit Trail

```yaml
COMPOSITION_AUDIT:
  package_id: '<unique>'
  task: '<task description>'
  composition_steps:
    - step: 'initial_retrieval'
      units_added: ['CTX-001', 'CTX-004', 'CTX-007']
      cost: 1200 tokens
    - step: 'supersession'
      units_removed: ['CTX-004'] # superseded by CTX-007
      units_remaining: ['CTX-001', 'CTX-007']
    - step: 'conflict_resolution'
      conflict: ['CTX-001 vs CTX-011']
      resolution: 'CTX-011 preferred (higher trust: 0.92 vs 0.78)'
      units_after: ['CTX-007', 'CTX-011']
    - step: 'closure'
      units_added: ['CTX-015'] # related to CTX-011
      final_package: ['CTX-007', 'CTX-011', 'CTX-015']
  completeness: 'adequate'
  total_cost: 1800 tokens
```

---

## Metrics

```yaml
COMPOSITION_METRICS:
  conflict_rate:
    formula: 'packages_with_conflicts / total_packages'
    target: '< 0.10'

  completeness_rate:
    formula: 'complete_packages / total_packages'
    target: '> 0.95'

  package_efficiency:
    formula: 'used_context / total_package_content'
    target: '> 0.70 (most content should be cited in reasoning)'

  supersession_rate:
    formula: 'superseded_units_in_candidates / total_candidates'
    insight: 'High rate suggests store needs cleanup'

  optimal_gap:
    formula: '1 - (greedy_value / oracle_value)'
    target: '< 0.15 (greedy is within 15% of optimal)'
```

---

## Experimental Proposals

### 1) Composition Strategy Comparison

Compare naive union, greedy selection, and lattice-optimized composition.

Measurements: decision_quality, package_size, composition_time, conflict_rate

### 2) Completeness Sensitivity Study

Measure how decision quality degrades as packages become increasingly incomplete.

Variables: completeness_level (100%, 80%, 60%, 40%, 20%)
Measurements: error_rate, constraint_violation_rate, rework_rate

### 3) Conflict Resolution Strategy Comparison

Compare trust-based, recency-based, and authority-based conflict resolution.

Measurements: resolution_accuracy, agent_decision_quality, resolution_time

---

## Research Questions

1. Can package completeness be verified efficiently (polynomial time)?
2. What is the practical gap between greedy and optimal package selection?
3. How do composition strategies interact with trust-aware retrieval?
4. Can conflict patterns be learned and predicted from historical data?
5. What algebraic properties are most important for reliable agent behavior?

---

## Connection to Existing Framework

This document extends:

- **Context granularity** → granularity as a property of the atoms in the algebra
- **Context storage/retrieval** → retrieval as the source of candidates for composition
- **Context value/decay** → value and cost as inputs to the optimization model
- **Agent trust** → trust as a conflict resolution input and composition filter
- **Goal-context interaction** → goals as inputs to required(task) computation

---

_Composition without formalism is guesswork. Formalism without composition is theory. The algebra bridges both._
