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
