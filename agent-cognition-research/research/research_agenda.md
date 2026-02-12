# Research Agenda: Agent Cognition and Context-Aware Development

## Overview

This document defines the research agenda for studying how AI agents can maintain context, track goals, and develop systems iteratively without losing accumulated understanding.

---

## Current Architecture Posture (2026-02-11)

### Operating posture

- Deterministic, local-first pipeline.
- Schema-validated stores and outputs.
- Concrete gates in CI (`cad check`, docs verify, retrieval regression, perf bench).
- Evidence artifacts are required for release decisions.

### Current strengths

- Retrieval and evaluation are deterministic with stable ordering and repeatable outputs.
- Local-first operation avoids network dependency and works in restricted CI.
- Core module boundaries are mostly clean (core logic is not CLI-bound).
- Artifact-driven governance exists (docs, eval outputs, and baselines).

### Current gaps blocking scale and product UX

- Derived data lifecycle is not first-class on all hot paths.
- Several user-facing workflows still use full-store load and recompute patterns.
- Search UX is not scale-ready (contains-only search lacks rank, diagnostics, explainability).
- Evidence artifacts can drift when refreshed piecemeal.
- Bundle conflict workflow detects issues but lacks actionable diff-first resolution.
- Project-root behavior is incomplete for monorepo/subdirectory execution.

### Root causes

- Repeated expensive derivations (DF stats, related graph, cost sizing, embeddings).
- No always-on persistent compiled index for partial loading.
- No single canonical evidence refresh flow tied to one run manifest.

### Evolution theme

Scale foundations + coherent evidence + search UX hardening, while preserving:

- local-first determinism
- minimal dependencies and transparent derived artifacts
- CLI as source of truth, with thin editor wrappers

### Gateable success metrics

Scale SLOs (synthetic stores, warm persistent caches, `scripts/ops/scale-bench.mjs`):

- 1k units: `cad ctx package` p95 < 250ms, `cad ctx semsearch` p95 < 75ms, `cad check` p95 < 300ms.
- 10k units: `cad ctx package` p95 < 900ms, `cad ctx semsearch` p95 < 300ms.

Quality invariants:

- Keep retrieval suite recall floors stable against baselines.
- Do not increase zero-hit retrieval cases.

Operator UX:

- One command refreshes release/evidence outputs and emits a manifest.
- Verifier checks manifest validity + artifact existence in < 100ms on warm filesystem.

Bundle UX:

- No silent overwrite by default.
- Conflict policy is explicit (`error`/`skip`) with actionable diffs.

---

## Research Domain

**Primary Focus**: Long-horizon agent reasoning in software development

**Core Questions**:

1. How can agents maintain continuity across sessions?
2. What representations best support agent memory?
3. How do context and goals interact in agent decision-making?
4. What prevents agents from "hallucinating" changes?
5. How can agents align with evolving system requirements?

---

## Research Themes

### Theme 1: Memory-Augmented Development

**Hypothesis**: Agents with structured memory outperform stateless agents on long-horizon development tasks.

**Research Questions**:

- What memory structures optimize agent performance?
- How should memory be organized for efficient retrieval?
- What is the optimal memory compression strategy?
- How do agents learn to use memory effectively?
- What memory failures correlate with agent errors?

**Experimental Approaches**:

```
EXPERIMENT: Memory Structure Comparison
  Variables:
    - Memory type: flat, hierarchical, graph
    - Retrieval: keyword, semantic, hybrid
    - Compression: none, summarization, abstraction
  Measures:
    - Task completion accuracy
    - Retrieval efficiency
    - Memory utilization
    - Error correlation
```

**Key Metrics**:

```
memory_utilization = relevant_retrievals / total_retrievals
memory_efficiency = decisions_supported / memory_size
memory_accuracy = correct_retrievals / total_retrievals
```

### Theme 2: Context Representation

**Hypothesis**: High-signal-density context representations improve agent decision quality.

**Research Questions**:

- What context features most influence decisions?
- How should context be structured for agent consumption?
- What is optimal context granularity?
- How do agents weigh different context types?
- When does context become noise?

**Experimental Approaches**:

```
EXPERIMENT: Context Density Study
  Variables:
    - Density: high, medium, low
    - Structure: prose, structured, hybrid
    - Scope: local, global, hierarchical
  Measures:
    - Decision accuracy
    - Decision latency
    - Context loading time
    - User satisfaction (if applicable)
```

**Key Metrics**:

```
context_signal_density = useful_information / total_information
context_relevance = applicable_context / loaded_context
context_staleness = outdated_context / total_context
```

### Theme 3: Goal Tracking and Alignment

**Hypothesis**: Explicit goal tracking prevents agent drift and improves outcome alignment.

**Research Questions**:

- How should goals be represented for agents?
- How do agents resolve goal conflicts?
- What causes goal drift?
- How can goal alignment be verified?
- What goal granularity optimizes behavior?

**Experimental Approaches**:

```
EXPERIMENT: Goal Hierarchy Study
  Variables:
    - Hierarchy depth: flat, shallow, deep
    - Conflict resolution: priority, weighting, negotiation
    - Update frequency: static, periodic, continuous
  Measures:
    - Goal achievement rate
    - Drift frequency
    - Conflict resolution quality
```

**Key Metrics**:

```
goal_alignment = aligned_actions / total_actions
goal_drift = unaligned_iterations / total_iterations
goal_conflict_rate = conflicts / decisions
```

### Theme 4: Iterative Development Patterns

**Hypothesis**: Agents with iteration memory avoid redundant work and regress less frequently.

**Research Questions**:

- How should iteration history be recorded?
- What iteration patterns predict success?
- How do agents learn from failed iterations?
- What causes "accidental rewrites"?
- How can safe optimization be enabled?

**Experimental Approaches**:

```
EXPERIMENT: Iteration Memory Study
  Variables:
    - History depth: none, recent, full
    - Learning: none, explicit, implicit
    - Rollback: disabled, manual, automatic
  Measures:
    - Redundant work rate
    - Regression frequency
    - Learning efficiency
```

**Key Metrics**:

```
redundancy_rate = duplicate_work / total_work
regression_rate = regressions / changes
learning_efficiency = improved_iterations / total_iterations
```

### Theme 5: Invariant Preservation

**Hypothesis**: Explicit invariants reduce agent-caused regressions.

**Research Questions**:

- What invariant representations are most effective?
- How should invariants be verified?
- Can agents infer invariants from code?
- What causes invariant violations?
- How should invariant conflicts be resolved?

**Experimental Approaches**:

```
EXPERIMENT: Invariant Effectiveness Study
  Variables:
    - Representation: implicit, explicit, formal
    - Verification: none, periodic, continuous
    - Enforcement: advisory, blocking
  Measures:
    - Violation rate
    - False positive rate
    - Development velocity impact
```

**Key Metrics**:

```
invariant_coverage = verified_invariants / total_invariants
violation_rate = violations / changes
false_positive_rate = false_violations / reported_violations
```

### Theme 6: Agent-System Co-Evolution

**Hypothesis**: Agents that update their understanding alongside system changes maintain better alignment.

**Research Questions**:

- How should agents track system evolution?
- What triggers understanding updates?
- How to detect understanding drift?
- Can agents anticipate system changes?
- How do agents handle breaking changes?

**Experimental Approaches**:

```
EXPERIMENT: Co-Evolution Study
  Variables:
    - Update trigger: manual, change-based, periodic
    - Drift detection: none, heuristic, learned
    - Adaptation: none, incremental, regenerative
  Measures:
    - Understanding accuracy
    - Adaptation speed
    - Error rates after changes
```

**Key Metrics**:

```
understanding_accuracy = correct_beliefs / total_beliefs
adaptation_speed = time_to_correct_understanding
post_change_error_rate = errors_after_change / actions_after_change
```

---

## Experimental Framework

### Controlled Experiments

```yaml
CONTROLLED_EXPERIMENT_TEMPLATE:
  setup:
    baseline_system: <reference system>
    agent_configuration: <agent settings>
    task_set: <defined tasks>

  variables:
    independent: <what we manipulate>
    dependent: <what we measure>
    controlled: <what we hold constant>

  protocol:
    initialization: <how experiments start>
    execution: <how tasks are performed>
    measurement: <how data is collected>
    analysis: <how results are interpreted>

  validity:
    internal: <controls for confounds>
    external: <generalization considerations>
```

### Observational Studies

```yaml
OBSERVATIONAL_STUDY_TEMPLATE:
  context:
    system: <system being observed>
    agents: <agents being studied>
    timeframe: <observation period>

  data_collection:
    what: <metrics and events>
    how: <collection methods>
    when: <collection schedule>

  analysis:
    patterns: <what patterns to look for>
    correlations: <relationships to test>
    causation: <causal inference approach>
```

### Case Studies

```yaml
CASE_STUDY_TEMPLATE:
  case:
    description: <what happened>
    context: <circumstances>
    actors: <agents involved>

  analysis:
    what_worked: <successes>
    what_failed: <failures>
    why: <explanations>

  learnings:
    principles: <derived principles>
    recommendations: <suggested practices>
    generalization: <applicability to other cases>
```

---

## Measurement Framework

### Primary Metrics

```yaml
PRIMARY_METRICS:
  effectiveness:
    - Task completion rate
    - Goal achievement rate
    - Error rate
    - Regression rate

  efficiency:
    - Time to completion
    - Resources consumed
    - Redundant work ratio
    - Context loading overhead

  alignment:
    - Goal alignment score
    - Constraint compliance
    - Invariant preservation
    - Decision quality
```

### Secondary Metrics

```yaml
SECONDARY_METRICS:
  learning:
    - Error rate over time
    - Adaptation speed
    - Pattern recognition accuracy

  robustness:
    - Performance under uncertainty
    - Recovery from errors
    - Handling of edge cases

  scalability:
    - Performance vs system size
    - Memory vs system complexity
    - Degradation characteristics
```

### Metric Collection

```yaml
METRIC_COLLECTION:
  automated:
    - Log analysis
    - Code diff analysis
    - Test result tracking

  semi_automated:
    - Structured agent output parsing
    - Decision record analysis

  manual:
    - Code review assessment
    - Goal alignment evaluation
    - Quality judgments
```

---

## Research Roadmap

### Phase 1: Foundation (Current)

**Objectives**:

- Establish cognitive infrastructure
- Define core concepts and protocols
- Create measurement framework
- Document baseline expectations

**Deliverables**:

- This research folder
- Core concept definitions
- Protocol specifications
- Registry structures

### Phase 2: Baseline Studies

**Objectives**:

- Measure agent behavior without infrastructure
- Identify common failure modes
- Establish performance baselines
- Validate measurement approaches

**Deliverables**:

- Baseline performance data
- Failure mode catalog
- Validated metrics

### Phase 3: Intervention Studies

**Objectives**:

- Test individual interventions
- Measure impact of context provision
- Evaluate goal tracking effects
- Assess memory augmentation

**Deliverables**:

- Intervention effect sizes
- Optimal configuration recommendations
- Refined protocols

### Phase 4: Integration Studies

**Objectives**:

- Test full cognitive infrastructure
- Measure compound effects
- Identify interaction effects
- Optimize combined system

**Deliverables**:

- Integrated system performance
- Best practice guidelines
- Production recommendations

### Phase 5: Generalization

**Objectives**:

- Test across different domains
- Validate with different agents
- Assess scalability
- Document limitations

**Deliverables**:

- Generalization boundaries
- Domain-specific adaptations
- Scaling guidelines

---

## Repository Execution Epics (Directly Executable)

### EPIC 1 (P0): Evidence refresh pipeline + manifest coherence

Objective:

- Make evidence reproducible and internally consistent across docs/eval/release outputs.

Deliverables:

- Canonical orchestrator (`scripts/refresh-evidence.mjs`) and `npm run evidence:refresh`.
- Manifest schema/types (`src/runtime/evidenceManifest.ts`) and tests (`test/evidenceManifest.test.ts`).
- CLI verifier surface (`cad ops evidence verify --manifest <path>`).

Manifest minimum fields:

- git HEAD and dirty flag
- environment (node/platform/arch)
- executed command list with args actually passed
- artifact list with existence, size, and timestamps

Acceptance:

- `npm run evidence:refresh` emits manifest that verifier accepts.
- Verifier fails deterministically on missing or mismatched artifacts.

### EPIC 2 (P0): Compiled context index + persistent cache lifecycle

Objective:

- Eliminate default per-command recomputation and stabilize scale behavior.

Deliverables:

- Standardized compiled index (`cad ctx index --mode markdown|json|both`).
- Persistent caches for retrieval corpus features + optional embeddings.
- Lifecycle commands (`cad ctx cache warm|status|clear`) with broader coverage.
- Default cache-aware path for package/search/eval with `--no-cache` escape hatch.

Engineering constraints:

- Fingerprint-keyed caches (store snapshot hash).
- Explicit cache versions (`retrieval-corpus.v1`, `semsearch-embeddings.v1`, `context-index.v1`).
- Safe fallback to compute on read failure or version mismatch.

Acceptance:

- Measurable p95 improvement at 1k+ units in `scripts/ops/scale-bench.mjs`.
- Tests for cache roundtrip, invalidation on unit mutation, and result stability with/without cache (`test/contextCache.test.ts`).

### EPIC 3 (P1): Ranked search (BM25) + unified tokenization

Objective:

- Make `cad ctx search` useful at 1k-10k units and tokenization-consistent across retrieval/search.

Deliverables:

- Shared tokenizer/normalizer module.
- `cad ctx search --mode contains|bm25 --limit --diagnostics --json`.
- Deterministic ranking with lexical tie-break (`score desc`, `id asc`).
- Diagnostics containing matched terms and IDF contribution summary.

Acceptance:

- Fixture tests assert deterministic top-N ordering.
- Warm-cache scale SLOs are met for 1k/10k stores.

### EPIC 4 (P1): Bundle conflict diffs + non-destructive conflict policy

Objective:

- Convert conflict detection into safe, actionable workflows.

Deliverables:

- `cad bundle import --conflict-report <file> --on-conflict error|skip` (default `error`).
- `cad bundle diff --from <file> [--json]` with deterministic per-item summary.
- Documentation playbook (diff -> choose policy -> import).

Acceptance:

- Deterministic conflict report schema and ordering in tests.
- Import never silently overwrites by default.

### EPIC 5 (P1/P2): Project-root ergonomics (monorepo/subdir-safe)

Objective:

- Ensure stores, caches, and outputs resolve consistently from any working directory.

Deliverables:

- Global `--project-root <path>` and `CAD_PROJECT_ROOT`.
- Shared runtime resolver used by CLI + SDK.
- Project-root keyed cache/index/evidence paths.

Acceptance:

- Tests verify `cad` execution from subdirectories still resolves/writes under intended root.

---

## Release Slicing

- v0.6.0: EPIC 1 hardening + EPIC 2 cache/index default-safe adoption.
- v0.6.1: EPIC 3 BM25 behind mode flag + tokenizer unification.
- v0.6.2: EPIC 4 bundle diff/conflict policy UX.
- v0.6.3: EPIC 5 project-root ergonomics (pull forward if monorepo pressure increases).

---

## Publication Strategy

### Academic Outputs

```yaml
PUBLICATION_TARGETS:
  conferences:
    - NeurIPS (ML foundations)
    - ICML (learning aspects)
    - AAAI (AI applications)
    - ICSE (software engineering)

  journals:
    - JAIR (AI research)
    - TSE (software engineering)
    - TOSEM (empirical methods)

  workshops:
    - LLM Agents workshops
    - AI for SE workshops
    - Agent memory workshops
```

### Research Artifacts

```yaml
ARTIFACTS:
  datasets:
    - Agent behavior logs
    - Decision records
    - Performance measurements

  tools:
    - Cognitive infrastructure implementation
    - Measurement frameworks
    - Analysis scripts

  benchmarks:
    - Task suites
    - Evaluation protocols
    - Baseline results
```

---

## Collaboration Opportunities

### Open Questions for Community

1. What other memory structures should be explored?
2. How do these ideas transfer to non-coding tasks?
3. What agent architectures best support this approach?
4. How should this integrate with existing agent frameworks?
5. What are the limits of context-based reasoning?

### Contribution Areas

```yaml
CONTRIBUTION_AREAS:
  conceptual:
    - New context representations
    - Novel goal structures
    - Memory architectures

  empirical:
    - Replication studies
    - New task domains
    - Agent comparisons

  engineering:
    - Tool implementations
    - Integration work
    - Scalability improvements
```

---

## Ethical Considerations

### Research Ethics

1. **Transparency**: Report all results, including failures
2. **Reproducibility**: Provide sufficient detail for replication
3. **Limitations**: Clearly state what this research does not show
4. **Generalization**: Be careful about overgeneralizing findings

### Application Ethics

1. **Agent Autonomy**: Consider implications of more capable agents
2. **Human Oversight**: Maintain appropriate human control
3. **Failure Modes**: Understand and document failure cases
4. **Misuse Potential**: Consider potential negative applications

---

## Success Criteria

### Research Success

```yaml
SUCCESS_CRITERIA:
  minimum_viable:
    - Framework implemented
    - Basic measurements collected
    - Initial findings documented

  good:
    - Statistically significant effects found
    - Practical recommendations possible
    - Community interest demonstrated

  excellent:
    - Substantial improvement demonstrated
    - Widely adopted framework
    - Influential publications
```

---

_Research without rigor is opinion. Rigor without relevance is exercise. We seek both._

---

## Learning Notes (Added)

### How this agenda is operationalized in this repository

Several parts of the agenda already have concrete “hooks”:

- retrieval quality claims -> `cad ctx eval` suites + baselines + regression gates
- deterministic behavior -> `cad check` + tests
- documentation/governance coherence -> docs generators + drift/link/traceability checks
- adoption/usage -> `cad metrics` + adoption snapshots/checks

If you add a new research question, consider adding at least one of:

- an eval case/suite,
- a measurable metric in `cad metrics`,
- or an experiment log entry under `docs/experiment-logs/`.

### Practical advice: keep inputs stable

To make results comparable over time:

- keep suite definitions under version control,
- prefer fixed budgets/top-k in experiments,
- and store outputs in a predictable artifact path (e.g., `docs/eval/latest/`) so regression scripts can compare them.
