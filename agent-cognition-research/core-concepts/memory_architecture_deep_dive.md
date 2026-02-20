# Memory Architecture Deep Dive: From Cognitive Science to Production Engineering

## Purpose

This document bridges cognitive science memory research with the engineering of agent memory systems. It provides the theoretical foundations, implementation patterns, and performance models for building memory architectures that give context-aware agents reliable, scalable, and efficient memory.

---

## Memory Systems Taxonomy

### Cognitive Science Foundation

Human memory research identifies distinct memory systems, each with unique characteristics and failure modes. These map directly to agent architecture components:

```
┌───────────────────────────────────────────────────────────────┐
│                    MEMORY SYSTEMS MAP                          │
├────────────────┬──────────────┬───────────────────────────────┤
│ Memory Type    │ Duration     │ Agent Architecture Analog      │
├────────────────┼──────────────┼───────────────────────────────┤
│ Iconic Memory  │ 250ms        │ Raw API request payload        │
│ Working Memory │ Seconds      │ Context package (active set)   │
│ Short-Term     │ Minutes      │ Agent session state            │
│ Long-Term      │ Permanent    │ Context store (YAML units)     │
│  ├─ Episodic   │ Event-based  │ Iteration records              │
│  ├─ Semantic   │ Knowledge    │ Context units (facts)          │
│  ├─ Procedural │ Skills       │ Component registry + prompts   │
│  └─ Prospective│ Future tasks │ Goal triggers (PROPOSED)       │
│ Meta-memory    │ Self-aware   │ Acceptance model + confidence  │
└────────────────┴──────────────┴───────────────────────────────┘
```

### Engineering Properties per Memory Type

| Memory Type      | Read Latency | Write Frequency | Capacity              | Consistency |
| ---------------- | ------------ | --------------- | --------------------- | ----------- |
| Working Memory   | < 1ms        | Per-decision    | 20 units (6000 chars) | Strong      |
| Session State    | < 5ms        | Per-iteration   | Unbounded (session)   | Session     |
| Episodic Store   | < 50ms       | Per-iteration   | ~1000 records         | Eventual    |
| Semantic Store   | < 10ms       | Per-change      | 10,000 units (target) | Strong      |
| Procedural Store | < 100ms      | Rare (deploy)   | ~100 prompts          | Strong      |

---

## Working Memory Architecture

### Capacity Model: The 7±2 Constraint

Working memory capacity is bounded by **chunk count**, not total information. A chunk is a coherent unit of information that can be processed as a single item:

```
Working Memory Budget:
  max_chunks = 7 ± 2 (Miller, 1956)

  Where 1 chunk = 1 context unit (in ContextOS terms)
  → max_units = 5-9 per context package for routine tasks
  → max_units = 3-5 per context package for complex reasoning

Chunking Efficiency:
  Expert agents chunk more information per unit:
    Novice:  "Error rate > 5%" → 1 chunk
    Expert:  "Error rate > 5% historically correlated with
             regression in module X when Y changes" → 1 chunk
             (same slot, more information)

  → Signal density directly increases effective working memory
```

### Attention Allocation Model

Working memory isn't uniform — items receive different attention (processing priority):

```
Attention Distribution (Cowan, 2001):
  Focus of attention: 1 item (the current decision)
  Active set: 3-4 items (directly relevant context)
  Peripheral: 3-4 items (potentially relevant, monitored)

  Mapping to context package:
    Focus:      The primary invariant for current task
    Active:     Goal + constraints + most relevant decision history
    Peripheral: Related components + adjacent tradeoffs

  Priority encoding in retrieval:
    focus_items:      score_multiplier = 2.0
    active_items:     score_multiplier = 1.0
    peripheral_items: score_multiplier = 0.5
```

---

## Long-Term Memory: Encoding and Retrieval

### Encoding Strength Model

How well a context unit is encoded determines retrieval success probability:

```
Encoding Strength Factors:
  E(unit) = depth × distinctiveness × elaboration × relevance

Where:
  depth:          How deeply the unit was processed at write time
                  Shallow: copied from template → low encoding
                  Deep: derived from analysis → high encoding

  distinctiveness: How unique the unit is in the store
                   Many similar units → interference → low retrieval
                   Unique → easy retrieval

  elaboration:    How many connections to other units
                  Isolated → easily forgotten
                  Well-connected → multiple retrieval paths

  relevance:      How frequently the unit supports decisions
                  Frequently used → strengthened
                  Never used → weakened (decay)
```

### Retrieval: Recognition vs Recall

Two fundamentally different retrieval modes with different performance profiles:

```
RECOGNITION (context-driven):
  "Does this context unit match my task?"
  Algorithm: Score units against task description (BM25/embedding)
  Accuracy: High for well-scoped queries
  Failure mode: Misses context that's relevant but not textually similar
  ContextOS implementation: `cad ctx package --task "..."`

RECALL (cue-driven):
  "What context do I need for this type of task?"
  Algorithm: Follow links from task type → canonical context set
  Accuracy: Depends on link quality
  Failure mode: Misses context not linked to task type
  ContextOS implementation: `cad ctx package --layer X` (layer-based recall)

OPTIMAL: Hybrid recognition + recall:
  1. Recall: Load canonical context for task type (layer 1-2)
  2. Recognize: Score remaining units against task (layer 3-4)
  3. Merge: Union of recalled + recognized, deduplicated
```

---

## Memory Consolidation Process

### From Working Memory to Long-Term Store

Context learned during agent operation must be consolidated into the persistent store:

```
CONSOLIDATION PIPELINE:

  Agent Session (ephemeral)
       │
       ▼
  [Decision Made] → decision_record.yaml
       │
       ▼
  [Consolidation Check]
       │
       ├── Is this a new constraint?     → Create context unit
       ├── Does this update an existing?  → Modify + version
       ├── Is this a temporary finding?   → Session-only (discard)
       └── Is this contradictory?         → Flag for human review

  Consolidation Quality Metrics:
    consolidation_rate = new_permanent_context / total_decisions
    target: 0.05-0.15 (5-15% of decisions produce lasting context)

    too_low (< 0.02): Agent is not learning from experience
    too_high (> 0.20): Agent is over-generalizing (storing noise)
```

### Spaced Repetition for Context Freshness

Apply spaced repetition algorithms (Leitner system) to context review:

```
REVIEW SCHEDULING:
  Box 1 (new/failing):    Review every 1 day
  Box 2 (learned once):   Review every 3 days
  Box 3 (twice correct):  Review every 7 days
  Box 4 (stable):         Review every 30 days
  Box 5 (well-known):     Review every 90 days

  Promotion:  Context is retrieved AND useful → promote one box
  Demotion:   Context is retrieved AND contradicted → demote to Box 1

  Application to ContextOS:
    review_interval_days field on each context unit
    `cad ctx review --due` lists units past their review interval
    After review: agent confirms or updates, interval adjusts
```

---

## Memory Interference and Forgetting

### Interference Theory

Two context units can interfere with each other, reducing retrieval quality:

```
PROACTIVE INTERFERENCE:
  Old context prevents retrieval of new context
  Example: CTX-100 "Use REST API" blocks retrieval of CTX-200 "Use GraphQL"
  Cause: Old unit has higher IDF score due to longer history
  Fix: Supersede old unit explicitly (CTX-200 supersedes CTX-100)

RETROACTIVE INTERFERENCE:
  New context degrades retrieval of old context
  Example: Adding 50 new context units about module X reduces precision
           for existing module X queries (dilution)
  Cause: Term frequency statistics shift, changing IDF scores
  Fix: Re-index after bulk additions; cap units per scope

RETRIEVAL-INDUCED FORGETTING:
  Retrieving some units makes un-retrieved related units HARDER to retrieve
  Example: Agent always retrieves CTX-010 for "security" queries
           CTX-011 (also security-related) becomes progressively harder to retrieve
  Cause: Acceptance model reinforcement of CTX-010 suppresses CTX-011
  Fix: Diversity requirement in retrieval (don't always return the same units)
```

---

## Memory Architecture Patterns

### Pattern 1: Tiered Memory (Current ContextOS)

```
Tier 1 — Hot (always loaded):     Core invariants, system purpose
Tier 2 — Warm (task-loaded):      Goal-relevant, scope-relevant context
Tier 3 — Cold (query-loaded):     Historical decisions, archived context
Tier 4 — Frozen (manual access):  Deprecated, superseded context

Promotion/Demotion Rules:
  Hot ← Warm:    Unit retrieved in >80% of recent sessions
  Warm ← Cold:   Unit retrieved >3 times in past week
  Cold ← Frozen: Unit referenced by active context unit
```

### Pattern 2: Associative Memory Network

```
Store context as a weighted graph where edge weight = association strength:

  CTX-001 ←──0.9──→ CTX-005   (strongly associated)
  CTX-001 ←──0.3──→ CTX-042   (weakly associated)
  CTX-005 ←──0.7──→ CTX-042   (moderately associated)

Retrieval by spreading activation:
  1. Activate seed nodes (matching the query)
  2. Spread activation to neighbors: activation_j += w_ij × activation_i
  3. Damping factor d = 0.85 (like PageRank)
  4. Converge after k iterations (typically k=3)
  5. Return nodes with activation above threshold

Advantages:
  - Discovers non-obvious connections
  - Naturally implements "related context" retrieval
  - Adapts to usage patterns (frequently co-retrieved units strengthen edges)
```

### Pattern 3: Schema-Based Memory

```
SCHEMAS:
  Authentication Schema:
    slots: [auth_protocol, token_type, session_management, security_constraints]
    default_values: [OAuth2, JWT, stateless, TLS_required]

  Database Schema:
    slots: [engine, connection_pool, query_pattern, migration_strategy]
    default_values: [PostgreSQL, pgBouncer, repository_pattern, flyway]

When agent encounters a task matching a schema:
  1. Activate schema → pre-fill slots with defaults
  2. Override defaults with task-specific context
  3. Any unfilled slot → explicitly flagged as unknown
  → Faster context loading, explicit gap identification
```

---

## Performance Engineering

### Memory Access Patterns and Optimization

```
ACCESS PATTERN ANALYSIS:
  Temporal locality:  Recently accessed units likely accessed again
    → LRU cache for working memory (hit rate ~70%)

  Spatial locality:   Units in same scope likely accessed together
    → Co-locate scope-adjacent units in storage layout

  Associative locality: Units with shared tags/references co-accessed
    → Pre-compute association clusters, batch-load clusters

Cache Hierarchy (inspired by CPU L1/L2/L3):
  L1 (in-process):  Last 50 units accessed, ~0.1ms
  L2 (local cache):  Current session's units, ~1ms
  L3 (compiled index): All units scored/indexed, ~10ms
  Main memory (disk): Raw YAML files, ~50ms
```

### Memory Pressure Model

```
Memory Pressure = (loaded_context_chars / available_budget)

pressure < 0.5:  COMFORTABLE — load more context freely
0.5 ≤ pressure < 0.8: MODERATE — prioritize high-signal units
0.8 ≤ pressure < 1.0: HIGH — aggressive filtering required
pressure ≥ 1.0: OVERLOADED — must evict or compress

Eviction Priority (lowest priority evicted first):
  1. Peripheral context (lowest retrieval score)
  2. Redundant context (high similarity to retained units)
  3. Stale context (oldest last_reviewed timestamp)
  4. Never evict: invariants, safety constraints, active goals
```

---

## Research Extensions

**1. Differential Privacy for Agent Memory**: Apply differential privacy guarantees to context stores — prove that individual context units cannot be reconstructed from retrieval patterns. Prevents side-channel attacks on proprietary context.

**2. Continual Learning Without Forgetting**: Borrow from continual learning (EWC, progressive neural networks) to add new context without degrading retrieval of existing context. Maintain "elastic weight" importance measures for context units.

**3. Memory Reconsolidation**: Every time a context unit is retrieved and used, update its encoding based on current task context (reconsolidate). This naturally adapts old context to current system state without explicit review.

**4. Dream-State Consolidation**: During idle periods, run synthetic "dream" queries against the context store and use the results to identify weak associations, redundancies, and gaps. Automated context store maintenance inspired by human sleep consolidation.

---

_Memory is not storage. Memory is the dynamic process of encoding, storing, retrieving, and reconsolidating knowledge in service of future decisions. Building it right is the difference between an agent that remembers and an agent that learns._
