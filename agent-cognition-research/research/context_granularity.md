# Context Granularity Rules

## Purpose

This document defines rules for how context should be structured, stored, and retrieved to maximize agent reasoning effectiveness while minimizing cognitive overhead.

---

## Core Principle

> Store context in small, atomic memory units with clearly scoped segments, non-redundant representations, and retrieval-friendly structure.

---

## Production Extension (2026-02-11)

For this repository, granularity applies to both canonical context units and derived retrieval artifacts.

- Canonical units (Markdown/YAML) remain source of truth.
- Derived artifacts (index/cache/manifest) are first-class and regeneratable.
- Granularity must support deterministic behavior and partial loading at 1k-10k units.

---

## Granularity Spectrum

```
GRANULARITY_LEVELS:

  Coarse                                                Fine
    |                                                    |
    v                                                    v
  [System] → [Domain] → [Module] → [Component] → [Detail]

  Coarse: "The system handles user authentication"
  Fine: "The validateToken function in auth.js checks JWT expiry"
```

### Level Definitions

```yaml
SYSTEM_LEVEL:
  scope: Entire system
  use_case: Understanding overall purpose
  example: 'This is a research framework for agent cognition'
  load_when: Always

DOMAIN_LEVEL:
  scope: Major functional area
  use_case: Understanding a domain's purpose and boundaries
  example: 'The context subsystem manages decision-shaping knowledge'
  load_when: Working in that domain

MODULE_LEVEL:
  scope: Discrete unit of functionality
  use_case: Understanding module responsibilities
  example: 'The goal_system module tracks objectives and priorities'
  load_when: Modifying that module

COMPONENT_LEVEL:
  scope: Single component or class
  use_case: Understanding specific implementation
  example: 'The GoalHierarchy class maintains parent-child goal relationships'
  load_when: Modifying that component

DETAIL_LEVEL:
  scope: Function, method, or data structure
  use_case: Understanding specific behavior
  example: 'The prioritize() method sorts goals by urgency then importance'
  load_when: Modifying that detail
```

---

## Storage Rules

### Rule 1: Atomic Units

**Definition**: Each context unit should express one complete idea.

```yaml
ATOMIC_UNIT_PROPERTIES:
  - Self-contained: Understandable without other context
  - Single-purpose: One reason to exist
  - Non-divisible: Further division loses meaning
  - Referenceable: Can be uniquely identified
```

**Good Example**:

```yaml
context_unit:
  id: CTX-001
  scope: authentication
  statement: 'All API endpoints require JWT authentication except /health'
  type: constraint
```

**Bad Example**:

```yaml
context_unit:
  statement: "The system uses JWT authentication which was chosen because
    it's stateless and we had experience with it from the previous
    project. All endpoints require it except health checks which
    are used by the load balancer. We considered session-based
    auth but rejected it due to scaling concerns."
  # This combines: constraint, rationale, decision, and tradeoff
```

### Rule 2: Clear Scoping

**Definition**: Every context unit must have explicit scope.

```yaml
SCOPE_REQUIREMENTS:
  - Component scope: What component this applies to
  - Temporal scope: When this is valid (always, conditional, temporary)
  - Applicability scope: What operations this affects
```

**Good Example**:

```yaml
context_unit:
  scope:
    component: payment_processing
    temporal: always
    applies_to: [charge, refund, void]
  statement: 'All monetary amounts must be in cents (integer)'
```

**Bad Example**:

```yaml
context_unit:
  statement: 'Use integers for money'
  # Missing: where, when, for what operations
```

### Rule 3: Non-Redundancy

**Definition**: Information should exist in exactly one place.

```yaml
REDUNDANCY_RULES:
  - No duplicate statements across context units
  - References instead of copies
  - Single source of truth per topic
  - Updates in one place propagate everywhere
```

**Enforcement**:

```
BEFORE storing new context:
  existing = search_context(new_context.topic)
  IF existing.matches(new_context):
    IF identical: REJECT "Duplicate"
    IF similar: MERGE or LINK
  ELSE:
    STORE new_context
```

### Rule 4: Retrieval-Friendly Structure

**Definition**: Context must be easily findable and loadable.

```yaml
RETRIEVAL_REQUIREMENTS:
  - Indexed by scope
  - Tagged by topic
  - Typed by category
  - Linked to related context
```

**Structure Template**:

```yaml
context_unit:
  id: <unique identifier>
  scope: <component/module/system>
  type: <constraint|invariant|tradeoff|intent|boundary>
  tags: [<topic tags>]
  related: [<linked context ids>]
  statement: <the actual context>
```

---

## What to Avoid

### 1. Narrative Explanations

**Problem**: Stories take space, hide key points, require interpretation.

```
AVOID:
  "When we were building the authentication system, we had a long discussion
   about whether to use sessions or tokens. After considering our deployment
   environment and the team's experience, we decided on JWT tokens because
   they're stateless and scale well with our microservices architecture."

PREFER:
  type: decision
  decision: "Use JWT tokens for authentication"
  rationale: "Stateless, scales with microservices"
  alternatives_rejected: ["session-based auth"]
```

### 2. Human Teaching Tone

**Problem**: Explanatory prose wastes tokens and obscures facts.

```
AVOID:
  "It's important to understand that our system processes payments
   asynchronously. This means that when a user submits a payment,
   they won't immediately know if it succeeded. You should keep
   this in mind when designing user interfaces."

PREFER:
  type: architectural
  statement: "Payment processing is asynchronous"
  implication: "UI must handle delayed confirmation"
```

### 3. Excessive Verbosity

**Problem**: More words without more signal.

```
AVOID:
  "The maximum number of retry attempts for failed API calls should
   not exceed 3. This limit helps prevent cascading failures and
   ensures that the system doesn't spend too much time on requests
   that are likely to fail."

PREFER:
  type: constraint
  statement: "API retry limit: 3 attempts"
  rationale: "Prevent cascading failures"
```

### 4. Historical Logs Without Intent

**Problem**: What happened without why is noise.

```
AVOID:
  "2024-01-15: Changed timeout from 30s to 60s
   2024-01-20: Changed timeout from 60s to 45s
   2024-02-01: Changed timeout to 50s"

PREFER:
  type: configuration
  current: "API timeout: 50s"
  rationale: "Balance between user experience (lower) and reliability (higher)"
  last_tuned: "2024-02-01"
  tuning_criterion: "P99 latency within 2x timeout"
```

---

## What to Prefer

### 1. Constraints

**Definition**: Limits on what can be done.

```yaml
CONSTRAINT_FORMAT:
  type: constraint
  statement: <what is limited>
  scope: <where this applies>
  hard_soft: <hard = never violate, soft = prefer not to violate>
  rationale: <why this constraint exists>
```

**Examples**:

```yaml
- type: constraint
  statement: 'Response time must be under 200ms for P95'
  scope: user-facing_endpoints
  hard_soft: soft
  rationale: 'User experience requirement'

- type: constraint
  statement: 'No direct database access from API handlers'
  scope: api_layer
  hard_soft: hard
  rationale: 'Enforce service layer abstraction'
```

### 2. Invariants

**Definition**: Conditions that must always be true.

```yaml
INVARIANT_FORMAT:
  type: invariant
  statement: <what must be true>
  scope: <where this applies>
  verification: <how to check>
  violation_consequence: <what breaks if violated>
```

**Examples**:

```yaml
- type: invariant
  statement: 'User ID is always a positive integer'
  scope: user_model
  verification: 'Check type and sign on user creation/update'
  violation_consequence: 'Foreign key errors, data corruption'

- type: invariant
  statement: 'Total items in cart equals sum of line item quantities'
  scope: cart_model
  verification: 'Assert on cart modification'
  violation_consequence: 'Incorrect pricing, order errors'
```

### 3. Decision Summaries

**Definition**: Key choices and their rationale.

```yaml
DECISION_FORMAT:
  type: decision
  decision: <what was chosen>
  rationale: <why this option>
  alternatives: [<rejected options>]
  reversibility: <easy/moderate/difficult/irreversible>
```

**Examples**:

```yaml
- type: decision
  decision: 'Use PostgreSQL for primary data store'
  rationale: 'ACID compliance, JSON support, team familiarity'
  alternatives: ['MongoDB', 'MySQL']
  reversibility: difficult

- type: decision
  decision: 'Implement event sourcing for order processing'
  rationale: 'Audit trail, replay capability, eventual consistency'
  alternatives: ['Traditional CRUD']
  reversibility: moderate
```

### 4. Cause → Effect Mappings

**Definition**: Direct relationships between actions and outcomes.

```yaml
CAUSE_EFFECT_FORMAT:
  type: cause_effect
  cause: <action or condition>
  effect: <resulting state or behavior>
  scope: <where this relationship holds>
```

**Examples**:

```yaml
- type: cause_effect
  cause: 'User deleted'
  effect: 'All user sessions invalidated, personal data queued for removal'
  scope: user_lifecycle

- type: cause_effect
  cause: 'Payment fails 3 times'
  effect: 'Order canceled, user notified, inventory released'
  scope: payment_processing

- type: cause_effect
  cause: 'API rate limit exceeded'
  effect: '429 response, request queued for retry after cooldown'
  scope: api_layer
```

---

## Granularity Selection Guide

### When to Use Coarse Granularity

```yaml
USE_COARSE_WHEN:
  - Communicating overall system purpose
  - Setting broad constraints
  - Defining non-goals
  - Establishing primary objectives

COARSE_GRANULARITY_EXAMPLES:
  - 'This system manages customer orders'
  - 'We do not handle payment processing'
  - 'Primary goal: sub-second response times'
```

### When to Use Fine Granularity

```yaml
USE_FINE_WHEN:
  - Defining component behavior
  - Specifying data formats
  - Documenting edge cases
  - Capturing implementation constraints

FINE_GRANULARITY_EXAMPLES:
  - 'Order IDs are UUIDs v4'
  - 'Null customer_name causes validation error'
  - 'Retry uses exponential backoff: base=1s, max=30s'
```

### Granularity Decision Tree

```
DECIDING_GRANULARITY:

  Q: How many components does this affect?
    > 5 components → Consider coarse granularity
    1-5 components → Consider module granularity
    1 component → Consider fine granularity

  Q: How often will this be retrieved?
    Very often → Make easily findable (good tags, clear scope)
    Occasionally → Normal structure
    Rarely → Consider if needed at all

  Q: How stable is this context?
    Very stable → Can be coarser (fewer updates needed)
    Frequently changing → Should be finer (localize changes)
```

---

## Compression Guidelines

### When to Compress

```yaml
COMPRESSION_TRIGGERS:
  - Multiple context units cover same topic
  - Detail no longer relevant
  - Redundancy detected
  - Memory budget exceeded
```

### How to Compress

```yaml
COMPRESSION_TECHNIQUES:
  merge:
    when: 'Multiple units express parts of same concept'
    how: 'Combine into single comprehensive unit'

  abstract:
    when: 'Details no longer needed'
    how: 'Replace details with summary'

  reference:
    when: 'Same information in multiple places'
    how: 'Single source with references'

  prune:
    when: 'Context no longer relevant'
    how: 'Archive or delete'
```

### Compression Verification

```
AFTER_COMPRESSION:
  VERIFY: Original information reconstructible if needed
  VERIFY: No loss of decision-critical information
  VERIFY: References still valid
  VERIFY: Scope still clear
```

---

## Quality Metrics

### Signal Density

```
signal_density = decisions_enabled / total_words
TARGET: High (more decisions per word)
```

### Retrieval Precision

```
retrieval_precision = relevant_retrieved / total_retrieved
TARGET: > 0.9
```

### Scope Clarity

```
scope_clarity = unambiguous_scope_interpretations / total_interpretations
TARGET: 1.0 (always clear)
```

### Redundancy Score

```
redundancy_score = unique_facts / total_facts
TARGET: 1.0 (no redundancy)
```

---

## Scale-Ready Granularity Extensions

### Derived Artifact Levels

```yaml
DERIVED_GRANULARITY_LEVELS:
  INDEX_ENTRY_LEVEL:
    scope: one context unit id mapped to source file/doc location
    purpose: direct lookup and partial loading

  CORPUS_FEATURE_LEVEL:
    scope: token DF, haystack text, related graph, cost sizing
    purpose: deterministic retrieval/search ranking

  EMBEDDING_LEVEL:
    scope: one context unit id to embedding/hash vector
    purpose: semsearch acceleration

  EVIDENCE_MANIFEST_LEVEL:
    scope: one coherent refresh run + artifact set
    purpose: CI/release evidence coherence
```

### Derived Artifact Structure

```yaml
derived_artifact:
  kind: <context_index|retrieval_corpus|embedding_cache|evidence_manifest>
  version: <schema_version>
  fingerprint: <content_hash>
  generated_at: <timestamp>
  source_roots: [<project_root_scoped_paths>]
```

### Deterministic Ranking Rules

```yaml
RANKING_RULES:
  primary_sort: score_desc
  tie_break: id_asc
  tokenizer: shared_canonical_rules
  diagnostics: [matched_terms, idf_summary, tie_break_reason]
```

### Scale Decision Checks

```
Q: Can this query be answered without full-store parse?
  Yes -> keep/add index-entry artifact
  No  -> split artifact until partial load is possible

Q: Does this data recompute each invocation?
  Yes -> promote to persistent cache keyed by fingerprint/version
  No  -> keep current lifecycle

Q: Are identical queries stable across runs?
  No  -> enforce deterministic tie-break + shared tokenizer
  Yes -> keep ranking policy
```

### Additional Metrics

```
partial_load_ratio = partial_load_retrievals / total_retrievals
TARGET: trending to 1.0 as store size grows

derived_recompute_rate = derived_recomputes / cache_eligible_invocations
TARGET: trending down with warm caches

ranking_stability = identical_result_sets / repeated_identical_queries
TARGET: 1.0
```

---

## Research Questions

1. What is the optimal unit size for context retrieval?
2. How does granularity affect agent decision quality?
3. Can agents learn to generate appropriately-grained context?
4. What tagging taxonomies best support retrieval?
5. How should granularity change over system maturity?

---

## Axioms

1. **Smaller is usually better**: Atomic units are easier to manage
2. **Scope is mandatory**: Context without scope is noise
3. **One fact, one place**: Redundancy breeds inconsistency
4. **Structure enables retrieval**: Unstructured context is unfindable
5. **Compress, don't accumulate**: Context should not grow without bound

---

_The goal is not to store everything. The goal is to store the right things in the right way._

---

## Learning Notes (Added)

### How granularity shows up in day-to-day ContextOS usage

In practice, granularity decisions show up as:

- retrieval packages that either feel “focused” (few high-signal units) or “noisy” (many low-signal units),
- frequent duplication across context units (same claim repeated with slight wording changes),
- or brittle ranking where small wording changes shift results unpredictably.

### Practical guidance for splitting/merging units

- Split when a unit contains multiple independent claims, or has mixed scopes (system + component).
- Merge when multiple units are near-identical and differ only in phrasing (but preserve unique evidence/rationale).

After a split/merge, validate retrieval quality by running:

```powershell
node dist/cli.js ctx package --task "..." --format summary --budget 2000
node dist/cli.js ctx eval --suite docs/eval/suites/retrieval-core.yml --mode package --top-k 10 --json --out docs/eval/latest/retrieval-report.json
```

### Edge case: “granularity drift” over time

As the system matures, itâ€™s normal for early broad units to become too coarse.
A healthy maintenance pattern is:

- deprecate the old broad unit with a clear supersession reason,
- add a small set of tighter scoped replacements,
- and link them via `related:` so retrieval can expand when needed.
