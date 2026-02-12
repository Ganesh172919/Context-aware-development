# Constraint Definition Template

## Usage

Use this template when defining constraints, invariants, or rules.
Select the appropriate section based on constraint type.

---

## Constraint Template

For general limitations on system behavior.

```yaml
# Constraint Definition

id: CON-XXX # Assign unique ID
name: <Short descriptive name>
type: constraint
category: <technical|business|safety|performance|process>

## Statement

statement:
  formal: |
    <Precise, unambiguous statement>

  informal: |
    <Human-readable explanation>

## Scope

scope:
  components:
    - <Affected component 1>
    - <Affected component 2>
  operations:
    - <Affected operation 1>
    - <Affected operation 2>
  temporal: <always|conditional|temporary>

## Classification

classification:
  hard_soft: <hard|soft> # hard = never violate, soft = prefer not to
  enforcement: <automatic|manual|advisory>
  priority: <1-10> # Higher = more important

## Rationale

rationale:
  why: |
    <Why this constraint exists>

  origin: |
    <Where this requirement came from>

  consequence_of_violation: |
    <What happens if violated>

## Verification

verification:
  method: |
    <How to check compliance>

  automated: <true|false>
  frequency: <continuous|on_change|periodic|manual>
  tool: <Verification tool if any>

## Exceptions

exceptions:
  - condition: <When exception applies>
    handling: <What to do in exception case>

## Metadata

metadata:
  created: YYYY-MM-DD
  last_verified: YYYY-MM-DD
  tags:
    - <tag1>
    - <tag2>
```

---

## Invariant Template

For conditions that must always be true.

```yaml
# Invariant Definition

id: INV-XXX # Assign unique ID
name: <Short descriptive name>
type: invariant
category: <functional|safety|data|architectural>

## Statement

statement:
  formal: |
    <Mathematical or logical expression>
    Example: ∀ user ∈ Users: user.age ≥ 0

  informal: |
    <Human-readable explanation>
    Example: User age must never be negative

## Scope

scope:
  components:
    - <Where this invariant applies>
  state_elements:
    - <What data this concerns>

## Verification

verification:
  assertion: |
    <Code-like assertion>
    Example: assert user.age >= 0

  check_points:
    - <When to verify: creation, modification, etc.>
  automated: <true|false>

## Violation Handling

violation:
  detection: |
    <How violations are detected>

  severity: <critical|high|medium|low>

  response:
    immediate: |
      <What happens immediately on violation>

    recovery: |
      <How to recover from violation>

## History

history:
  established: YYYY-MM-DD
  established_by: <Decision or iteration>
  violation_count: <Number of past violations>
  last_violation: <Date if any>
```

---

## Boundary Template

For defining what's in and out of scope.

```yaml
# Boundary Definition

id: BND-XXX # Assign unique ID
name: <Short descriptive name>
type: boundary
category: <scope|responsibility|interface|domain>

## Definition

boundary:
  in_scope:
    - <Explicit inclusion 1>
    - <Explicit inclusion 2>

  out_of_scope:
    - <Explicit exclusion 1>
    - <Explicit exclusion 2>

  gray_areas:
    - item: <Ambiguous area>
      resolution: <How to handle>

## Rationale

rationale:
  why_these_boundaries: |
    <Why boundaries are drawn here>

  what_would_change_them: |
    <Conditions that might shift boundaries>

## Interface Points

interfaces:
  - with: <Adjacent system/component>
    boundary_type: <api|data|event|etc>
    responsibilities:
      ours: <What we handle>
      theirs: <What they handle>

## Enforcement

enforcement:
  how: |
    <How boundary is enforced>

  violations:
    - pattern: <Common violation pattern>
      prevention: <How to prevent>
```

---

## Tradeoff Template

For documenting explicit tradeoffs.

```yaml
# Tradeoff Definition

id: TRD-XXX # Assign unique ID
name: <Short descriptive name>
type: tradeoff

## Tradeoff

tradeoff:
  chose: |
    <What was chosen>

  over: |
    <What was sacrificed>

  gained:
    - <Benefit 1>
    - <Benefit 2>

  sacrificed:
    - <Cost 1>
    - <Cost 2>

## Context

context:
  situation: |
    <When this tradeoff was made>

  constraints: |
    <What forced the choice>

## Reversibility

reversibility:
  level: <easy|moderate|difficult|irreversible>

  reversal_cost: |
    <What it would take to reverse>

  reconsideration_trigger: |
    <When this should be reconsidered>

## Impact

impact:
  components:
    - <Affected component 1>
    - <Affected component 2>
  ongoing_effects:
    - <Continuing consequence 1>
```

---

## Examples

### Technical Constraint

```yaml
id: CON-001
name: API Response Size Limit
type: constraint
category: technical

statement:
  formal: '∀ response ∈ APIResponses: size(response) ≤ 10MB'
  informal: 'API responses must not exceed 10MB'

scope:
  components: [api_gateway, all_endpoints]
  operations: [GET, POST, PUT responses]
  temporal: always

classification:
  hard_soft: hard
  enforcement: automatic
  priority: 8

rationale:
  why: 'Prevent memory issues, ensure reasonable client handling'
  origin: 'Platform limitations, client compatibility'
  consequence_of_violation: 'Request rejection, client failures'

verification:
  method: 'Check response Content-Length header'
  automated: true
  frequency: continuous
  tool: api_gateway_middleware
```

### Data Invariant

```yaml
id: INV-001
name: Order Total Consistency
type: invariant
category: data

statement:
  formal: '∀ order: order.total = Σ(item.price × item.quantity) for item in order.items'
  informal: 'Order total must equal sum of line item totals'

scope:
  components: [order_service]
  state_elements: [order.total, order.items]

verification:
  assertion: |
    calculated_total = sum(item.price * item.quantity for item in order.items)
    assert order.total == calculated_total
  check_points:
    - order creation
    - item addition
    - item modification
    - item removal
  automated: true

violation:
  detection: 'Assertion failure in order validation'
  severity: high
  response:
    immediate: 'Block order submission'
    recovery: 'Recalculate total from line items'
```

### Scope Boundary

```yaml
id: BND-001
name: Payment Processing Boundary
type: boundary
category: responsibility

boundary:
  in_scope:
    - Transaction initiation
    - Payment status tracking
    - Refund processing
    - Transaction logging

  out_of_scope:
    - Payment credential storage
    - PCI compliance (handled by gateway)
    - Currency conversion
    - Subscription management

  gray_areas:
    - item: Failed payment retry logic
      resolution: In scope for policy, out of scope for execution

rationale:
  why_these_boundaries: 'Minimize PCI scope while maintaining control'
  what_would_change_them: 'Bringing payment processing in-house'

interfaces:
  - with: payment_gateway
    boundary_type: api
    responsibilities:
      ours: Transaction requests, webhook handling
      theirs: Actual payment processing, security
```

---

## Best Practices

1. **Be precise**: Formal statements reduce ambiguity
2. **Explain why**: Rationale prevents circumvention
3. **Define verification**: How to check matters
4. **Consider exceptions**: Real world is messy
5. **Track violations**: Learn from failures

---

_Constraints without documentation are easily forgotten. Constraints with documentation are system architecture._

---

## Learning Notes (Added)

### How constraints are represented in ContextOS (in this repo)

Depending on the kind of constraint, it may map to:

- a **context unit** (`type: constraint`) when it shapes decisions and needs retrieval,
- an **invariant** when it can be mechanically checked and should block regressions,
- a **decision record** when it exists because of a tradeoff that should remain auditable.

Practical heuristic:

- if violating the constraint should fail CI -> it belongs as an invariant (or should be backed by one),
- if it mainly guides design choices -> capture it as a context unit and link to the decision/invariant.

### Verification note

Constraints that are purely prose tend to decay. When possible, include:

- a concrete verification command (`cad check`, tests, docs gates),
- and a reference to the enforcement code/test.
