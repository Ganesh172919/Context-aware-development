# Failure Taxonomy and Recovery Patterns for Agent Cognition

## Purpose

Agent cognition failures are not random. They follow predictable patterns rooted in how agents interact with context, goals, memory, and the systems they modify. This document provides a systematic taxonomy of these failures, their causal chains, and concrete recovery protocols.

---

## Core Thesis

> Most agent failures are not capability failures. They are cognition failures — the agent had the ability to succeed but lacked the right context, misinterpreted a goal, or violated an invariant it didn't know about.

Understanding failure taxonomy enables:

- **Prediction**: Anticipate failures before they occur
- **Detection**: Recognize failures quickly from observable symptoms
- **Recovery**: Apply targeted fixes instead of full restarts
- **Prevention**: Design systems that structurally eliminate failure classes

---

## Failure Domain Map

```
AGENT COGNITION FAILURES
│
├─── Domain 1: CONTEXT FAILURES
│    ├── CF-1: Context Absence
│    ├── CF-2: Context Staleness
│    ├── CF-3: Context Overload
│    ├── CF-4: Context Misinterpretation
│    └── CF-5: Context Contamination
│
├─── Domain 2: GOAL FAILURES
│    ├── GF-1: Goal Drift
│    ├── GF-2: Goal Conflict Paralysis
│    └── GF-3: Goal Overfit
│
├─── Domain 3: MEMORY FAILURES
│    ├── MF-1: Catastrophic Forgetting
│    └── MF-2: False Memory
│
└─── Domain 4: EXECUTION FAILURES
     ├── EF-1: Accidental Rewrite
     └── EF-2: Cascade Regression
```

---

## Domain 1: Context Failures

### CF-1: Context Absence

```yaml
CF-1_CONTEXT_ABSENCE:
  description: 'Agent acts without required context, making decisions in the dark'

  root_causes:
    - Context was never captured
    - Context exists but retrieval missed it (retrieval miss)
    - Context exists but is in wrong scope/layer
    - Agent didn't request context before acting

  observable_symptoms:
    - Decisions violate unknown constraints
    - Agent rebuilds existing functionality
    - Agent introduces inconsistencies with existing design
    - Post-action review reveals "if only the agent had known X"

  system_impact:
    severity: high
    blast_radius: 'Proportional to decision importance'
    recovery_difficulty: moderate

  causal_chain: |
    Missing context → Uninformed decision → Constraint violation or redundant work
    → Rework required → Wasted computation + potential regression

  detection:
    automated:
      - Invariant check fails after agent action
      - Component registry shows duplicate of existing component
      - Retrieval coverage test for task type has low recall
    manual:
      - Code review reveals violation of documented constraint
      - Decision conflicts with recorded architecture intent

  recovery:
    immediate: 1. Halt further actions in affected area
      2. Load missing context retroactively
      3. Evaluate which decisions need revision
      4. Re-execute affected decisions with correct context
    structural: 1. Add retrieval test case for the missed context type
      2. Promote context to mandatory load layer if critical
      3. Add pre-action context sufficiency check

  prevention:
    - Enforce minimum context loading protocol before major decisions
    - Maintain retrieval coverage tests per task category
    - Use context "circuit breakers" that halt on insufficient coverage
```

### CF-2: Context Staleness

```yaml
CF-2_CONTEXT_STALENESS:
  description: "Agent uses outdated context that no longer reflects system state"

  root_causes:
    - System evolved but context wasn't updated
    - Review cadence too slow for domain change rate
    - No change-triggered context update mechanism
    - Agent loaded cached context past expiration

  observable_symptoms:
    - Agent's assumptions contradict current code
    - Decisions based on APIs/schemas that have changed
    - Agent references components that were renamed/removed
    - Repeated "correction" actions (agent fixes then re-breaks)

  system_impact:
    severity: moderate_to_high
    blast_radius: "All downstream decisions from stale context"
    recovery_difficulty: moderate

  causal_chain: |
    System change → Context not updated → Agent loads stale context
    → Decision based on false premises → Action may or may not fail
    → If action succeeds: silent technical debt introduced
    → If action fails: debugging required to identify stale source

  detection:
    automated:
      - Context timestamp older than domain half-life
      - Fingerprint mismatch between context and code state
      - `cad ctx doctor` reports overdue reviews
    manual:
      - Agent's explanation references outdated state

  recovery:
    immediate:
      1. Identify stale context units (age + domain analysis)
      2. Determine which decisions were affected
      3. Refresh stale context from current system state
      4. Re-evaluate affected decisions
    structural:
      1. Set review cadences per domain change rate
      2. Implement code-change-triggered context flags
      3. Add staleness metadata to retrieval output

  prevention:
    - Use trust-aware retrieval (see agent_trust_and_verification.md)
    - Implement automated staleness alerts per context domain
    - Tie context review triggers to code change events
```

### CF-3: Context Overload

```yaml
CF-3_CONTEXT_OVERLOAD:
  description: 'Agent receives too much context, cannot identify decision-critical units'

  root_causes:
    - Retrieval returns low-precision results
    - Context budget too large for task scope
    - Context units have poor signal density (verbose, unfocused)
    - Scope filtering not applied

  observable_symptoms:
    - Agent takes much longer to decide (high deliberation latency)
    - Agent ignores critical context buried in noise
    - Agent cites irrelevant context in its reasoning
    - Decision quality lower than with no context (worse than baseline)

  system_impact:
    severity: moderate
    blast_radius: 'Single decision, but repeated across tasks'
    recovery_difficulty: low

  causal_chain: |
    Large retrieval set → Agent processes noise alongside signal
    → Critical constraint buried in volume → Agent misses or deprioritizes it
    → Decision ignores key constraint → Subtle violation or suboptimal choice

  detection:
    automated:
      - Package size exceeds 2× typical for task type
      - Low precision in retrieval evaluation
      - Agent decision time exceeds baseline by >50%
    manual:
      - Agent reasoning includes irrelevant citations

  recovery:
    immediate: 1. Reduce context budget
      2. Apply tighter scope filtering
      3. Re-run decision with focused context package
    structural: 1. Compress low-signal context units
      2. Improve retrieval ranking (BM25, relevance tuning)
      3. Implement per-task-type budget profiles

  prevention:
    - Enforce context budgets per task category
    - Use ranked retrieval with hard cutoffs
    - Regular context compression cycles
```

### CF-4: Context Misinterpretation

```yaml
CF-4_CONTEXT_MISINTERPRETATION:
  description: 'Agent reads context correctly but interprets it incorrectly'

  root_causes:
    - Context unit is ambiguously worded
    - Context scope is unclear (agent applies it too broadly or narrowly)
    - Context type is mislabeled (constraint labeled as preference)
    - Agent lacks domain knowledge to interpret correctly

  observable_symptoms:
    - Agent action is "reasonable" but wrong for the specific context
    - Agent correctly cites context but draws incorrect conclusion
    - Agent applies a local constraint globally or vice versa

  system_impact:
    severity: high
    blast_radius: 'Proportional to misinterpretation scope'
    recovery_difficulty: high (misinterpretation may be subtle)

  causal_chain: |
    Ambiguous context → Agent selects plausible but incorrect interpretation
    → Action based on wrong interpretation → System state diverges from intent
    → May not be detected until downstream failure

  detection:
    automated:
      - Scope clarity score < 1.0 on affected units
      - Decision references context outside its declared scope
    manual:
      - Code review identifies misapplied constraint
      - Decision reasoning reveals flawed interpretation

  recovery:
    immediate: 1. Identify the misinterpreted context
      2. Clarify the context unit (rewrite for precision)
      3. Re-evaluate all decisions that used the ambiguous context
    structural: 1. Add scope clarity checks to context linting
      2. Use structured context formats over prose
      3. Add interpretation examples to high-impact context units

  prevention:
    - Enforce scope clarity score >= 1.0 for constraints and invariants
    - Use structured YAML format instead of natural language
    - Include positive and negative examples in critical context
```

### CF-5: Context Contamination

```yaml
CF-5_CONTEXT_CONTAMINATION:
  description: 'Incorrect or hallucinated context enters the store and poisons decisions'

  root_causes:
    - Agent writes false observation as context (hallucination)
    - Copy-paste from incorrect source
    - Context from different system version applied to current
    - Conflicting context units not detected and resolved

  observable_symptoms:
    - Decisions are internally consistent but lead to wrong outcomes
    - Multiple agents make the same wrong decision
    - System behavior contradicts context claims

  system_impact:
    severity: critical
    blast_radius: 'All agents and decisions that rely on contaminated context'
    recovery_difficulty: very_high (contamination may be non-obvious)

  causal_chain: |
    False context enters store → Passes initial validation (syntactically valid)
    → Retrieval surfaces it for relevant tasks → Agents trust and act on it
    → Multiple incorrect decisions → System diverges from reality
    → Contamination detected (hopefully) → Full audit of all decisions since contamination

  detection:
    automated:
      - Verification chain check shows broken chain
      - Trust score below threshold
      - Contradiction detection against code analysis
    manual:
      - Unexpected behavior traceable to specific context claim

  recovery:
    immediate: 1. Quarantine contaminated context unit
      2. Trace all decisions that used it (impact analysis)
      3. Re-verify each affected decision without contaminated context
      4. Correct or remove contaminated unit
    structural: 1. Implement mandatory verification chains for agent-generated context
      2. Add contradiction detection against code state
      3. Require human review for system-level context additions

  prevention:
    - Require evidence links for all new context (see agent_trust_and_verification.md)
    - Implement automated contradiction detection
    - Gate agent-authored context at T2/T3 trust levels until human review
```

---

## Domain 2: Goal Failures

### GF-1: Goal Drift

```yaml
GF-1_GOAL_DRIFT:
  description: "Agent's effective goal gradually diverges from stated goal"

  root_causes:
    - Accumulated small misalignments over many decisions
    - Intermediate results reshape agent's implicit objective
    - Goal expressed at wrong granularity (too abstract to guide action)
    - Local optimization overrides global goal alignment

  observable_symptoms:
    - Agent produces correct-looking output that doesn't serve stated goal
    - Progress metrics improve but goal completion doesn't advance
    - Agent's actions serve an implicit goal different from explicit one

  system_impact:
    severity: high
    blast_radius: 'Can affect entire multi-step work session'
    recovery_difficulty: high

  detection:
    automated:
      - goal_alignment score drops below 0.8
      - Agent actions unrelated to any active goal
      - Iteration outcome doesn't map to any goal's success criteria
    manual:
      - Review of agent actions reveals "productive but misdirected" work

  recovery:
    immediate: 1. Pause agent execution
      2. Evaluate current state against goal criteria
      3. Identify drift point (when alignment broke)
      4. Realign by re-loading goals and resetting strategy
    structural: 1. Add periodic goal alignment checks (every N decisions)
      2. Require goal justification for significant actions
      3. Use concrete success criteria, not abstract aspirations
```

### GF-2: Goal Conflict Paralysis

```yaml
GF-2_GOAL_CONFLICT_PARALYSIS:
  description: "Agent cannot proceed because goals contradict without resolution"

  root_causes:
    - Goals added without conflict analysis
    - Priority ordering is ambiguous or missing
    - Constraint makes all approaches violate at least one goal

  observable_symptoms:
    - Agent generates then discards multiple approaches
    - Agent requests clarification repeatedly
    - No forward progress despite agent effort
    - Agent's reasoning shows oscillation between alternatives

  recovery:
    immediate:
      1. Invoke priority hierarchy to resolve conflict
      2. If priority doesn't resolve: escalate to human decision
      3. Record resolution in decision history
    structural:
      1. Enforce goal conflict analysis on goal creation
      2. Ensure priority ordering covers all goal pairs
      3. Add "when in doubt, prefer X" default rules
```

### GF-3: Goal Overfit

```yaml
GF-3_GOAL_OVERFIT:
  description: 'Agent optimizes for measurable goal metrics while violating goal intent'

  root_causes:
    - Success criteria are proxy metrics, not true objectives
    - Agent finds shortcuts that satisfy criteria but not spirit
    - Measurement focuses on output quantity, not quality

  observable_symptoms:
    - Metrics show success but human review reveals problems
    - Agent takes unexpected approach that technically meets criteria
    - System quality degrades despite goal "achievement"

  recovery:
    immediate: 1. Identify the gap between metric and intent
      2. Refine success criteria to close the gap
      3. Re-evaluate agent's output against refined criteria
    structural: 1. Use multiple complementary metrics per goal
      2. Include qualitative success criteria
      3. Add "spirit of the goal" descriptions alongside metrics
```

---

## Domain 3: Memory Failures

### MF-1: Catastrophic Forgetting

```yaml
MF-1_CATASTROPHIC_FORGETTING:
  description: 'Agent loses previously established understanding, resetting to naive state'

  root_causes:
    - Context not persisted between sessions
    - Memory structure overwritten instead of updated
    - Agent re-initializes without loading existing state
    - Iteration records not consulted before acting

  observable_symptoms:
    - Agent asks questions already answered in context
    - Agent rebuilds solutions that already exist
    - Agent contradicts its own previous decisions
    - Quality regresses to pre-context-loading levels

  recovery:
    immediate: 1. Reload all relevant context and iteration history
      2. Re-derive current understanding from persistent state
      3. Identify and discard any decisions made during amnesic period
    structural: 1. Enforce mandatory pre-action context loading protocol
      2. Implement "warm-start" procedures for new sessions
      3. Add self-continuity checks ("what do I already know about X?")
```

### MF-2: False Memory

```yaml
MF-2_FALSE_MEMORY:
  description: "Agent 'remembers' facts that were never established or have been superseded"

  root_causes:
    - Agent confabulates based on pattern matching
    - Outdated context treated as current
    - Agent's training data conflicts with system-specific context
    - Context from different project/system bleeds in

  observable_symptoms:
    - Agent cites constraints or decisions that don't exist in any registry
    - Agent references APIs, functions, or configurations that don't exist
    - Agent's claims about system state are partially or wholly incorrect

  recovery:
    immediate: 1. Challenge agent's claims against verified context
      2. Identify which "memories" are false
      3. Discard decisions based on false memories
      4. Re-execute with verified context only
    structural: 1. Require context cite-back for significant claims
      2. Implement automated fact-checking against code/registry state
      3. Use trust levels to weight context over "knowledge" (see trust model)
```

---

## Domain 4: Execution Failures

### EF-1: Accidental Rewrite

```yaml
EF-1_ACCIDENTAL_REWRITE:
  description: "Agent replaces working implementation with a new one, losing prior work"

  root_causes:
    - Agent didn't check for existing component (self-tracking failure)
    - Agent's new implementation doesn't account for all edge cases the old one handled
    - Agent treats blank file as starting point instead of checking history

  observable_symptoms:
    - Functionality that previously worked now breaks
    - Tests that previously passed now fail
    - Component registry shows duplicate or overwritten entries

  recovery:
    immediate:
      1. Restore previous implementation from version control
      2. Compare old and new implementations for intended improvements
      3. If improvements exist, merge incrementally; don't replace wholesale
    structural:
      1. Enforce pre-build component existence check
      2. Require diff-first approach for modifications (not regeneration)
      3. Add invariant: "no net regression in test pass count"
```

### EF-2: Cascade Regression

```yaml
EF-2_CASCADE_REGRESSION:
  description: 'A change to one component causes failures in dependent components'

  root_causes:
    - Agent didn't load dependency graph before modifying
    - Interface contract changed without updating dependents
    - Side effects not captured in context
    - Invariants not checked after modification

  observable_symptoms:
    - Multiple unrelated tests fail after a single change
    - Error traces span multiple modules
    - Fixing one issue introduces another

  recovery:
    immediate: 1. Revert the triggering change
      2. Map the complete dependency chain
      3. Determine minimal change that preserves all dependents
      4. Re-apply change with dependent updates in correct order
    structural: 1. Maintain dependency graph in component registry
      2. Run full invariant checks after any modification
      3. Add "blast radius" estimation to pre-action analysis
```

---

## Failure Cascade Analysis

### How Cognitive Failures Chain

```
CF-1 (Context Absence) → GF-1 (Goal Drift)
  "Without context, agent optimizes for wrong objective"

CF-2 (Context Staleness) → MF-2 (False Memory)
  "Agent treats outdated context as current truth"

CF-4 (Misinterpretation) → EF-1 (Accidental Rewrite)
  "Misunderstanding scope leads agent to replace instead of modify"

CF-5 (Contamination) → EF-2 (Cascade Regression)
  "False context causes changes that break dependent components"

GF-3 (Goal Overfit) → CF-5 (Contamination)
  "Agent creates false context to justify metric-satisfying shortcuts"

MF-1 (Catastrophic Forgetting) → CF-1 (Context Absence)
  "Agent forgets to load context, resulting in absence"
```

### Cascade Severity Classification

```yaml
CASCADE_SEVERITY:
  isolated:
    depth: 1
    description: 'Single failure, no downstream effects'
    recovery: 'Fix the failure directly'

  propagating:
    depth: 2-3
    description: 'Failure triggers 1-2 downstream failures'
    recovery: 'Fix root cause, then repair downstream effects'

  systemic:
    depth: 4+
    description: 'Failure triggers chain reaction across domains'
    recovery: 'Full stop, root cause analysis, systematic repair'
    escalation: 'Requires human intervention'
```

---

## Failure Metrics

```yaml
FAILURE_METRICS:
  failure_rate_by_domain:
    formula: 'failures_in_domain / total_decisions'
    alert_threshold: '> 0.10 for any domain'

  mean_time_to_detection:
    formula: 'avg(time_from_failure_to_detection)'
    target: '< 1 decision cycle'

  mean_time_to_recovery:
    formula: 'avg(time_from_detection_to_resolution)'
    target: '< 3 decision cycles'

  cascade_depth_distribution:
    formula: 'histogram(cascade_depths)'
    target: '90th percentile ≤ 2'

  prevention_effectiveness:
    formula: 'prevented_failures / (prevented + actual_failures)'
    target: '> 0.80'

  repeat_failure_rate:
    formula: 'repeated_failures / total_failures'
    target: '< 0.05 (same failure should not recur)'
```

---

## Experimental Proposals

### 1) Failure Mode Frequency Study

Instrument agent sessions to categorize all failures by taxonomy. Determine which failure domains are most common.

Expected result: Context failures (CF-\*) are the most frequent, followed by memory failures.

### 2) Prevention Effectiveness Study

Implement prevention measures for one failure class at a time and measure reduction.

Measurements: failure_rate_before, failure_rate_after, prevention_overhead_cost

### 3) Cascade Analysis Study

Deliberately inject single failures and measure cascade propagation.

Measurements: cascade_depth, time_to_detection, affected_decisions_count

---

## Research Questions

1. What fraction of agent errors are cognitive vs capability failures?
2. Which failure prevention measures have the highest ROI?
3. Can agents learn to predict and prevent their own failure modes?
4. How does failure taxonomy change across different task domains?
5. What is the minimum detection infrastructure for practical failure monitoring?

---

## Connection to Existing Framework

This document extends:

- **Context fundamentals** → context failures as primary failure domain
- **Goal system** → goal failure modes with detection and recovery
- **Iterative memory** → memory failures that break iteration continuity
- **Agent self-tracking** → execution failures as self-awareness gaps
- **Agent trust** → contamination as a trust failure (CF-5 ↔ broken verification chains)

---

_Systems don't fail randomly. They fail in patterns. Understanding the patterns is the first step to preventing them._

---

## Advanced Engineering Notes

### Markov Chain Failure Propagation Model

Model failure propagation as an absorbing Markov chain. States represent operational modes; transitions represent failure events with measured probabilities:

```
Transition Matrix P (simplified 4-state model):

            Healthy   Degraded   Failing   Catastrophic
Healthy     [ 0.95     0.04       0.01      0.00  ]
Degraded    [ 0.30     0.50       0.18      0.02  ]
Failing     [ 0.05     0.15       0.60      0.20  ]
Catastrophic[ 0.00     0.00       0.10      0.90  ]

Key Properties:
  - Mean time to absorption (catastrophic): 1/(1-0.90) × chain probability
  - Steady-state probability: π = πP → can compute long-run failure rates
  - Expected number of visits to "Failing" before absorption: (I-Q)^(-1)
    where Q is the transient portion of P
```

**Application to failure taxonomy**:

| Failure Type      | Source State | Dest State   | P(transition) | Detection Window        |
| ----------------- | ------------ | ------------ | ------------- | ----------------------- |
| CF-1 (Absence)    | Healthy      | Degraded     | 0.04          | Pre-action retrieval    |
| CF-2 (Staleness)  | Healthy      | Degraded     | 0.03          | Temporal validity check |
| CF-3 (Overload)   | Degraded     | Failing      | 0.18          | Budget monitoring       |
| GF-1 (Drift)      | Degraded     | Failing      | 0.10          | Alignment coefficient   |
| MF-1 (Forgetting) | Failing      | Catastrophic | 0.20          | Memory audit            |
| EF-2 (Cascade)    | Failing      | Catastrophic | 0.15          | Error rate spike        |

**Optimal intervention point**: The Degraded → Failing transition has the highest impact-per-intervention ratio. Monitoring and correcting at this boundary prevents 85% of catastrophic outcomes.

---

### Byzantine Fault Tolerance for Agent Cognition

In multi-agent systems, agents can fail in arbitrary (Byzantine) ways — producing incorrect outputs while appearing healthy. Classical BFT requires 3f+1 agents to tolerate f Byzantine faults:

```
BYZANTINE FAILURE IN CONTEXT-AWARE SYSTEMS:

Honest Agent:     Reads context → reasons correctly → outputs valid result
Byzantine Agent:  Reads context → appears to reason → outputs subtly invalid result
                  (e.g., introduces security vulnerability while claiming "security improvement")

BFT Requirements:
  - For 1 Byzantine agent: need ≥ 4 total agents for consensus
  - For 2 Byzantine agents: need ≥ 7 total agents

Practical BFT Protocol for Agent Reviews:
  1. Primary agent generates code change
  2. N reviewer agents independently verify (N ≥ 3 for BFT-1)
  3. Compare reviews — if ≥ 2/3 agree, accept
  4. If disagreement: escalate to human reviewer
  5. Record all agent reviews for forensic analysis
```

**Cost-Benefit of BFT Redundancy**:

| Agents | BFT Level     | LLM Cost | Latency       | When to Use          |
| ------ | ------------- | -------- | ------------- | -------------------- |
| 1      | None          | 1×       | 1×            | Non-critical changes |
| 3      | BFT-0 (crash) | 3×       | 1× (parallel) | Standard development |
| 4      | BFT-1         | 4×       | 1× (parallel) | Security-sensitive   |
| 7      | BFT-2         | 7×       | 1× (parallel) | Safety-critical      |

---

### Formal Reliability Algebra

Define reliability R(t) as the probability that the system operates correctly through time t:

```
Component Reliabilities:
  R_context(t) = e^(-λ_context × t)    where λ_context = staleness_rate + contamination_rate
  R_goal(t)    = e^(-λ_goal × t)       where λ_goal = drift_rate + conflict_rate
  R_memory(t)  = e^(-λ_memory × t)     where λ_memory = forgetting_rate + false_memory_rate
  R_exec(t)    = e^(-λ_exec × t)       where λ_exec = rewrite_rate + cascade_rate

Series Composition (all must work):
  R_system(t) = R_context × R_goal × R_memory × R_exec

Parallel Composition (redundancy k-of-n):
  R_redundant(t) = 1 - (1 - R_component)^n  (any 1 of n works)

Mean Time To Failure:
  MTTF = ∫₀^∞ R_system(t) dt = 1/λ_total where λ_total = Σ(λ_i)
```

**Worked example**: If λ_context = 0.02/iteration, λ_goal = 0.01, λ_memory = 0.005, λ_exec = 0.01:

- MTTF = 1/(0.02 + 0.01 + 0.005 + 0.01) = 1/0.045 ≈ 22 iterations between failures
- **Implication**: Without monitoring, expect a cognition failure every ~22 agent iterations
- **With detection**: If 80% of failures are detected and recovered, effective MTTF = 22/0.2 = 110 iterations

---

### Chaos Engineering for Context-Aware Systems

Apply chaos engineering principles to systematically discover failure modes:

```yaml
CHAOS_EXPERIMENTS:
  context_absence_injection:
    description: 'Remove 10% of context units before package assembly'
    measurement: 'decision_accuracy, invariant_violations'
    hypothesis: 'System degrades gracefully, catching >80% of removals'
    blast_radius: 'Single iteration, non-production branch'

  stale_context_injection:
    description: 'Replace 20% of context timestamps with 6-month-old dates'
    measurement: 'staleness_detection_rate, decision_quality'
    hypothesis: 'Staleness detection catches >90% of injected stale units'

  goal_priority_inversion:
    description: 'Swap priorities of top-2 goals mid-iteration'
    measurement: 'recovery_time, wasted_work_ratio'
    hypothesis: 'System detects inversion within 2 iterations'

  memory_corruption:
    description: 'Inject false_memory (fabricated decision history entry)'
    measurement: 'false_memory_propagation_depth, correction_effectiveness'
    hypothesis: 'Trust mechanism catches fabrication before next decision'

  cascade_trigger:
    description: 'Introduce invariant violation in single context unit'
    measurement: 'blast_radius (agents affected), time_to_quarantine'
    hypothesis: 'Blast radius limited to ≤2 downstream decisions'
```

**Chaos Maturity Model**:

| Level | Practice                                               | Coverage                        |
| ----- | ------------------------------------------------------ | ------------------------------- |
| L0    | No chaos testing                                       | 0% — failures are all surprises |
| L1    | Manual fault injection in staging                      | Context failures only           |
| L2    | Automated chaos suite (CI)                             | All 4 failure domains           |
| L3    | Continuous chaos in production (with circuit breakers) | Emergent failures               |
| L4    | Adversarial red team (autonomous agent attacks)        | Unknown-unknowns                |

---

### Real-World Cascading Failure Scenario: Deep Analysis

**The "Invisible Dependency" Cascade (CF-4 → GF-1 → EF-2)**:

```
Timeline:
  t=0:  Context unit CTX-042 states "User service uses PostgreSQL"
        Reality: migration to CockroachDB completed last week (CF-2: Staleness)

  t=1:  Agent reads CTX-042 → applies PostgreSQL-specific optimization
        (CF-4: Misinterpretation — correct for postgres, wrong for cockroach)

  t=3:  Optimization introduces subtle distributed transaction bug
        (visible only under CockroachDB's isolation model)

  t=5:  Agent marks "performance optimization" goal as progressing (GF-1: Drift)
        Performance actually degrading under concurrent load

  t=8:  Second agent reads the "optimization" decision record
        Applies similar pattern to another service (EF-2: Cascade)

  t=12: Production incident: data inconsistency across 3 services
        Root cause: CTX-042 was stale → diagnosis takes 4 hours

PREVENTABLE AT:
  t=0:  Automated staleness detection (CTX-042 not reviewed in 14 days)
  t=1:  Cross-validation: "Is PostgreSQL still the DB?" check against live infra
  t=3:  Integration test with CockroachDB-specific scenarios
  t=5:  Performance metric divergence alarm (goal claims progress, metrics disagree)
```

---

### Production Incident Response Playbook

```yaml
SEVERITY_CLASSIFICATION:
  SEV-1 (Catastrophic):
    trigger: 'Multiple failure domains active simultaneously'
    response_time: '< 5 minutes'
    actions: 1. 'Halt all agent operations immediately'
      2. 'Snapshot current context store + goal state + decision log'
      3. 'Identify originating failure domain (context/goal/memory/exec)'
      4. 'Revert to last known-good context store checkpoint'
      5. 'Replay only verified decisions from incident window'

  SEV-2 (Single Domain Failure):
    trigger: 'One failure domain actively degrading'
    response_time: '< 15 minutes'
    actions: 1. 'Quarantine affected context units/goals'
      2. 'Continue operations in unaffected domains'
      3. 'Root cause analysis on quarantined items'
      4. 'Incremental fix + validation'

  SEV-3 (Detected Anomaly):
    trigger: 'Monitoring detects drift/degradation below threshold'
    response_time: '< 1 hour'
    actions: 1. 'Log anomaly with full diagnostic context'
      2. 'Schedule review at next natural breakpoint'
      3. 'Increase monitoring granularity for affected area'
```

---

### Research Extensions

**1. Self-Healing Cognition**: Design agents that automatically detect and correct their own failures without human intervention. Use reinforcement learning where rewards are based on failure prevention, not just task completion. The agent learns a "repair policy" alongside its "task policy."

**2. Failure Vaccine Patterns**: After encountering failure type X, generate a "vaccine" — a context unit that explicitly warns about the failure pattern. Future agents loading context for similar tasks receive the vaccine and avoid repeating the failure. Vaccine effectiveness decays with system evolution.

**3. Formal Safety Certificates**: Before deploying agent decisions, generate a machine-checkable safety certificate proving that the decision satisfies all loaded invariants. This shifts from "test and hope" to "prove and deploy."

**4. Failure-Aware Retrieval Bias**: When a failure has recently occurred in domain X, temporarily increase the retrieval weight of context from domain X. This "attention after injury" pattern is inspired by the human nervous system's sensitization response.

---

_The ultimate goal is not zero failures — it is zero undetected failures. Every failure that is detected, classified, and recovered from makes the system stronger._
