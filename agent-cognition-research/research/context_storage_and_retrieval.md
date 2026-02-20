# Context Storage and Retrieval for Agentic Development

## Purpose

This document extends the research agenda with a focused treatment of how context
should be stored, indexed, and retrieved so agents can act correctly without
re-deriving system understanding.

The core premise is unchanged:

- Context is compressed, high-signal memory.
- Storage design determines retrieval quality.
- Retrieval quality determines decision quality.

---

## Repository Snapshot (2026-02-11)

Current posture for this repository:

- Production-leaning and deterministic.
- Local-first by default.
- Schema-validated stores and outputs.
- CI uses concrete gates and release evidence artifacts.

Observed current state:

- Retrieval quality is already strong at top-k=10 (suite recall roughly 0.94-1.00; MRR varies by suite).
- Warm performance is low-latency at current repository scale (tens of ms for `cad check` and `ctx package`; sub-ms semsearch in microbenchmarks).
- Scale risk remains architectural because many commands still rely on "load full store -> derive features" unless a pre-warmed cache path is used.

---

## Definitions

### Context Unit

An atomic, decision-shaping statement with explicit scope and type.

Required properties:

- Self-contained
- Single-purpose
- Scoped (where it applies)
- Referenceable (unique ID)

### Context Index

A retrieval structure that maps queries to context units.

Examples:

- Scope index (system/domain/module/component)
- Type index (constraint/decision/invariant/etc)
- Tag index (topic keywords)
- Goal index (goal -> relevant context)
- Component index (component -> relevant context)

### Retrieval Pathway

The sequence of steps used to load context for a task.

Typical pathway:

1. Identify active goal
2. Load core invariants
3. Query by scope
4. Query by task tags
5. Validate minimal sufficiency

### Context Package

A minimal set of context units required to make a decision.

Properties:

- Complete for the decision
- Small enough to be processed quickly
- Traceable to sources

---

## Storage Strategies

### 1) Hierarchical Storage

Structure context by granularity and scope.

Example structure:

- System -> Domain -> Module -> Component -> Detail

Benefits:

- Natural navigation
- Matches granularity rules
- Easy to prune at boundaries

Risks:

- Cross-cutting context can be duplicated
- Over-indexed by location, under-indexed by goal

Use when:

- System boundaries are clear
- Human navigation matters
- Context mostly local to components

### 2) Graph-Based Storage

Represent context units as nodes, with explicit links.

Links:

- related_to
- depends_on
- supersedes
- conflicts_with

Benefits:

- Captures cross-cutting relationships
- Great for tracing rationale
- Supports retrieval by traversal

Risks:

- Requires discipline to maintain links
- Harder to view without tooling

Use when:

- Context is highly interconnected
- Decisions depend on multiple domains

### 3) Tag-Based Storage

Use tags as the primary retrieval key.

Benefits:

- Flexible and lightweight
- Fast search and filtering

Risks:

- Tag sprawl and inconsistency
- Ambiguous retrieval without scope

Use when:

- System evolves quickly
- Many ad-hoc or exploratory tasks

### 4) Goal-Indexed Storage

Attach context units to goals, and retrieve by goal.

Benefits:

- Direct alignment with agent objectives
- Reduces irrelevant context

Risks:

- Context can become goal-specific and stale
- Requires consistent goal taxonomy

Use when:

- Goals are explicit and stable
- Work is strongly goal-driven

---

## Scale Bottlenecks and Root Causes

### Bottleneck 1: repeated expensive derivations

- Token DF stats recomputed frequently.
- Related graph recomputed frequently.
- Cost sizing recomputed frequently.
- Embeddings can be recomputed without persistent cache.

### Bottleneck 2: missing default compiled index path

- Markdown/YAML are good canonical sources.
- Without compiled derived index, fast partial loading is difficult.
- Many paths still parse large store surfaces to answer small queries.

### Bottleneck 3: operator-heavy evidence refresh

- Multiple artifacts can drift when regenerated independently.
- Evidence needs one canonical refresh flow with one manifest.

---

## Target Storage and Retrieval Architecture

### Canonical vs derived

Canonical sources remain:

- Markdown and YAML context stores.

Derived first-class artifacts:

- Compiled context index (`context-index.v1`).
- Retrieval corpus caches (`retrieval-corpus.v1`).
- Optional semsearch embedding caches (`semsearch-embeddings.v1`).
- Evidence manifest for coherence checks.

### Compiled index and cache lifecycle

Required behavior:

- `cad ctx index --mode markdown|json|both` produces stable index output.
- `cad ctx cache warm|status|clear` manages persistent derived data.
- `cad ctx package`, `cad ctx semsearch`, and `cad ctx eval` prefer cache/index by default.
- `--no-cache` remains available for debugging.

Safety requirements:

- Key artifacts by stable store fingerprint.
- Version every cache artifact explicitly.
- Auto-invalidate on fingerprint/version mismatch.
- Fall back to recompute on cache read failure.

### Partial-loading requirement

The JSON compiled index should map IDs to file/doc offsets so retrieval can load only selected docs/units instead of parsing the entire store.

---

## Search Hardening Plan

Upgrade `cad ctx search` from contains-only behavior to:

- `--mode contains|bm25`
- `--limit`
- `--diagnostics`
- `--json`

Determinism requirements:

- rank by score descending
- break ties by ID ascending
- stable tokenization/normalization shared with retrieval path

Diagnostics should report:

- matched terms
- IDF contribution summary
- tie-break explanation

---

## Retrieval Pathways

### Goal-Driven Retrieval

```
INPUT: goal
LOAD: primary goal, relevant secondary goals
QUERY: context units tagged to goal
FILTER: by scope and task
RETURN: minimal context package
```

### Task-Driven Retrieval

```
INPUT: task
IDENTIFY: task scope + component targets
QUERY: invariants, constraints, decisions
FILTER: by temporal validity
RETURN: minimal context package
```

### Failure-Driven Retrieval

```
INPUT: detected conflict or failure
LOAD: related decision history
QUERY: invariants and tradeoffs
RETURN: conflict context package
```

### Pre-Action Retrieval (Protocol-Aware)

```
LOAD: system purpose + core invariants (always)
LOAD: relevant constraints
LOAD: active goals
LOAD: decision history for affected area
```

---

## Retrieval Failure Modes and Mitigation

### 1) Retrieval Miss

Problem: required context is not retrieved.

Signals:

- Decisions violate known constraints
- Post-action review reveals missing rationale

Mitigation:

- Mandatory load of core invariants
- Scope index as a minimum fallback
- Retrieval coverage tests (per task type)

### 2) Retrieval Overload

Problem: too much context is loaded.

Signals:

- Long deliberation times
- Agent ignores context

Mitigation:

- Context budget per task
- Aggressive filtering by scope + goal
- Compression cycles

### 3) Stale Context

Problem: context is retrieved but outdated.

Signals:

- Conflicts with current code or decisions
- Repeated correction steps

Mitigation:

- Validity fields with review intervals
- Post-change update protocol
- Automated staleness flags based on timestamps

### 4) Context Conflict

Problem: retrieved context units contradict each other.

Signals:

- Conflicting constraints
- Multiple incompatible decisions

Mitigation:

- Conflict resolution protocol
- Superseding links
- Single-source enforcement per topic

### 5) Scope Ambiguity

Problem: context has unclear applicability.

Signals:

- Same unit used across unrelated tasks
- Misinterpretation of boundaries

Mitigation:

- Explicit scope fields
- Scope clarity checks
- Context linting

### 6) Duplication

Problem: same fact stored in multiple places.

Signals:

- Divergent updates
- Repeated context units with slight differences

Mitigation:

- Redundancy checks on capture
- Merge or link instead of copy

---

## Experimental Designs and Metrics

### Retrieval Strategy Comparison

Compare hierarchical vs graph vs tag vs goal-indexed retrieval.

Measurements:

- decision_accuracy
- retrieval_precision
- time_to_first_correct_action
- context_load_time

### Index Ablation Study

Remove one index (tags, scope, goals) at a time.

Measurements:

- retrieval_miss_rate
- context_overload_rate
- decision_rework_rate

### Compression Impact Study

Evaluate how context compression affects decisions.

Variables:

- compression_level: none, moderate, aggressive

Measurements:

- decision_accuracy
- retrieval_latency
- conflict_rate

### Stale Context Injection Study

Deliberately include outdated context in some trials.

Measurements:

- error_rate
- correction_time
- staleness_detection_rate

---

## Metrics (Suggested)

```
retrieval_precision = relevant_retrieved / total_retrieved
retrieval_recall = relevant_retrieved / total_relevant
context_overload_rate = overloaded_tasks / total_tasks
staleness_rate = stale_units / retrieved_units
coverage_rate = tasks_with_required_context / total_tasks
```

Add scale and quality gates:

```
package_p95_ms_1k < 250
semsearch_p95_ms_1k < 75
cad_check_p95_ms_1k < 300
package_p95_ms_10k < 900
semsearch_p95_ms_10k < 300
retrieval_recall_floor >= baseline
zero_hit_delta <= 0
```

Benchmark harness reference: `scripts/ops/scale-bench.mjs`.

---

## Implementation Notes

- Use atomic context units with explicit scope and type.
- Maintain a lightweight index for quick retrieval.
- Require updates on significant changes.
- Enforce single-source-of-truth per topic.
- Use one shared tokenizer across retrieval and search.
- Prefer warm persistent caches for user-facing commands.
- Keep embedding cache opt-in when disk footprint is a concern.

---

## Alignment With Existing Principles

This document extends:

- Context fundamentals (high-signal memory)
- Granularity rules (atomic units + scope)
- Goal-context interaction (goal-driven retrieval)
- Protocols (pre-action context loading)

---

_Storage is the memory. Retrieval is the reasoning. Both determine what an agent can do._

---

## Learning Notes (Added)

### Where to see these ideas in code (this repo)

If you want the concrete implementation counterparts:

- context parsing/serialization: `src/context-engine/io.ts`, `src/context-engine/serialize.ts`
- package selection/scoring: `src/context-engine/retrieval.ts`
- deterministic semantic-ish search: `src/context-engine/semanticSearch.ts`
- eval harness and reports: `src/context-engine/evaluation.ts` + `docs/eval/`
- caches/local-state: `src/runtime/*` and `.cad/`

### Practical experiments you can run locally

1. Compare lexical vs semsearch behavior:

```powershell
node dist/cli.js ctx search "goal alignment" --mode bm25 --diagnostics
node dist/cli.js ctx semsearch "goal alignment" --dims 512 --diagnostics
```

2. Evaluate recall floors:

```powershell
node dist/cli.js ctx eval --suite docs/eval/suites/retrieval-core.yml --mode both --top-k 10 --json --out docs/eval/latest/retrieval-report.json
```

3. Run a scale/perf smoke benchmark (if your environment permits):

```powershell
npm run perf:scale:smoke
```

---

## Advanced Engineering Notes

### Storage Engine Tradeoffs: LSM-Tree vs B-Tree for Context

Context stores have a distinctive access pattern: **write-infrequently, read-frequently** (WIFRF). This guides storage engine selection:

```
ACCESS PATTERN ANALYSIS:
  Write frequency:  ~10-50 context units per development session
  Read frequency:   ~100-500 retrievals per session
  Write:Read ratio: 1:10 to 1:50 → heavily read-biased

B-Tree (e.g., SQLite):
  Read:  O(log N) — excellent for read-heavy workload
  Write: O(log N) — moderate, with write amplification ~10-30×
  Space: O(N) — compact, no space amplification
  Best for: < 100K units (current ContextOS scale target)

LSM-Tree (e.g., LevelDB, RocksDB):
  Read:  O(log N × L) where L = levels — reads check multiple levels
  Write: O(1) amortized — excellent for write-heavy (compaction deferred)
  Space: O(N × amplification) — space amplification during compaction
  Best for: > 1M units (future federated scale)

RECOMMENDATION:
  Current (< 10K units): SQLite B-tree → optimal read performance
  v2.0 (10K-100K units): SQLite FTS5 → full-text search built-in
  v3.0 (100K-1M units): RocksDB + custom index → write-optimized
  v4.0 (> 1M federated): Distributed LSM with tiered compaction
```

**Write Amplification Analysis**:

| Engine          | Write Amp | Read Amp | Space Amp          | Net Score (WIFRF)   |
| --------------- | --------- | -------- | ------------------ | ------------------- |
| SQLite WAL      | 2-3×      | 1×       | 1×                 | **Best**            |
| LevelDB         | 10-30×    | 2-4×     | 1.1×               | Worst for reads     |
| RocksDB (tuned) | 8-15×     | 1-2×     | 1.1-1.3×           | Good for mixed      |
| LMDB            | 1×        | 1×       | 2× (copy-on-write) | Best for read-heavy |

---

### Learned Index Structures for Context

Traditional indexes (B-trees, hash maps) treat the key distribution as unknown. **Learned indexes** exploit the fact that context unit IDs and scopes have predictable distributions:

```
Concept:
  Replace index lookup with a learned function f(key) → position

  Traditional B-tree: O(log N) comparisons per lookup
  Learned index:      O(1) prediction + O(log ε) local search
                      where ε = model prediction error

For Context IDs (CTX-001, CTX-002, ...):
  Distribution: sequential integers → perfect linear model
  Lookup: f(CTX-k) = k × record_size → O(1) direct access

For Scope-based retrieval:
  Distribution: hierarchical (system/domain/module/component)
  Model: Decision tree (2-3 levels) → O(1) routing to correct subtree

For Tag-based retrieval:
  Distribution: Zipfian (few popular tags, long tail of rare tags)
  Model: Hash table for top-100 tags, B-tree for tail
  Expected improvement: 2-5× faster than uniform B-tree for common queries
```

---

### Embedding Retrieval: HNSW Analysis

When using semantic search (semsearch), the choice of approximate nearest neighbor (ANN) algorithm matters:

```
HNSW (Hierarchical Navigable Small World):
  Build time:  O(N × log(N) × M) where M = max connections per node
  Query time:  O(log(N) × ef) where ef = search beam width
  Memory:      O(N × M × d) where d = embedding dimension
  Recall@10:   > 0.95 with ef=200, M=16

Comparison for Context Embeddings (d=512):
  N = 1K units:   HNSW unnecessary — brute force O(N×d) = 0.5M ops (sub-ms)
  N = 10K units:  HNSW marginally useful — brute = 5M ops (~5ms), HNSW ~1ms
  N = 100K units: HNSW essential — brute = 50M ops (~50ms), HNSW ~2ms
  N = 1M units:   HNSW critical — brute = 500M ops (~500ms), HNSW ~5ms

QUANTIZATION:
  Full precision (float32):  512 × 4 = 2,048 bytes/unit
  Half precision (float16):  512 × 2 = 1,024 bytes/unit (< 1% recall loss)
  Product quantization (8b): 512 × 1 = 512 bytes/unit (2-5% recall loss)
  Binary quantization (1b):  512/8 = 64 bytes/unit (10-15% recall loss)

  At N=10K: Full = 20MB, PQ = 5MB, Binary = 640KB
  → Binary quantization viable for pre-filtering, full precision for re-ranking
```

---

### Query Planning for Multi-Index Retrieval

When multiple indexes exist (scope, type, tag, goal, component, semantic), the retrieval engine should use **cost-based query planning** analogous to SQL query optimizers:

```
Query: "Find invariant context units related to authentication for goal GOAL-003"

Candidate Plans:
  Plan A: type_index(invariant) ∩ tag_index(authentication) ∩ goal_index(GOAL-003)
    Cost: |type=invariant| × |tag=auth| × |goal=GOAL-003| / N²
    Estimated: 50 × 30 × 20 / 10000² = 0.003 → 0.3% of store → ~30 units

  Plan B: goal_index(GOAL-003) → filter(type=invariant) → filter(tag~=auth)
    Cost: |goal=GOAL-003| × selectivity(type) × selectivity(tag)
    Estimated: 20 × 0.05 × 0.03 = 0.03 → ~1 unit

  Plan C: semsearch("authentication invariant GOAL-003") → rerank
    Cost: O(N × d) brute or O(log N × ef) HNSW
    Estimated: ~10 candidates, rerank to ~3

Optimizer selects: Plan B (smallest intermediate set)
```

**Implementation in retrieval engine**:

```typescript
interface QueryPlan {
  steps: QueryStep[];
  estimated_cost: number; // estimated units scanned
  selectivity: number; // fraction of store accessed
}

function optimizeQuery(filters: Filter[]): QueryPlan {
  // Sort filters by selectivity (most selective first)
  const sorted = filters.sort((a, b) => a.selectivity - b.selectivity);
  // Execute in order: most selective filter narrows set fastest
  return {
    steps: sorted.map((f) => ({ index: f.index, predicate: f.predicate })),
    estimated_cost: sorted.reduce((acc, f) => acc * f.selectivity, storeSize),
    selectivity: sorted.reduce((acc, f) => acc * f.selectivity, 1.0)
  };
}
```

---

### Storage Tiering Strategy

Context units have different access frequencies. Apply storage tiering to optimize cost and performance:

```
HOT TIER (memory/SSD, < 1ms access):
  Contents: Core invariants, active goals, recent decisions
  Size: ~5% of total store (most accessed, highest signal)
  Eviction: LRU with pinning for invariants

WARM TIER (local disk, < 10ms access):
  Contents: All context units in current project scope
  Size: ~20% of total store
  Eviction: Time-based (units not accessed in 30 days → cool)

COLD TIER (compressed archive, < 100ms access):
  Contents: Historical iterations, archived decisions, deprecated context
  Size: ~75% of total store
  Access: On-demand decompression + caching

PROMOTION/DEMOTION:
  Promote: If unit accessed 3+ times in 1 hour → promote one tier
  Demote:  If unit not accessed in 7 days → demote one tier
  Pin:     Invariants and safety constraints always stay in hot tier
```

---

### Research Extensions

**1. Self-Tuning Index Selection**: Monitor query patterns and automatically create/drop indexes based on observed workload. Use the "half-space trees" algorithm to detect workload shifts and trigger index reconfiguration.

**2. Predictive Pre-fetching**: Based on task description, predict which context units will be needed before the agent requests them. Use a sequence model trained on (task_description, context_units_accessed) pairs.

**3. Co-Design of Storage and Retrieval**: Joint optimization of storage layout and retrieval algorithm. Instead of choosing storage then optimizing retrieval, use Bayesian optimization over the combined (storage_config, retrieval_config) space to find the globally optimal configuration.

**4. Content-Defined Chunking for Context Compression**: Apply content-defined chunking (CDC) algorithms used in deduplication systems to identify and merge redundant fragments across context units. Expected 20-40% storage reduction for mature repositories.

---

_Storage determines what an agent can remember. Retrieval determines what it can think about right now. Together they define the cognitive capacity of the system._
