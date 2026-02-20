# Agent Trust and Verification in Context-Aware Systems

## Purpose

Context units are currently treated as equally trustworthy. This is a dangerous simplification. A human-authored invariant, an agent-generated observation, and an inferred heuristic have fundamentally different reliability profiles. This document introduces a formal trust model for context units and the verification chains that support or erode that trust.

---

## Core Problem

Not all context is equally reliable. Trust asymmetries exist because:

- **Source variance**: Human experts, junior developers, AI agents, and automated tools produce context of different quality
- **Temporal drift**: Context that was true yesterday may be false today
- **Inferential distance**: Direct observations are more reliable than multi-step inferences
- **Verification state**: Some context is verified by tests; some is unverified belief

Without a trust model, agents treat hallucinated context identically to verified fact.

---

## Trust Model

### Trust Levels

```yaml
TRUST_LEVELS:
  T5_VERIFIED:
    label: 'Mechanically Verified'
    description: 'Context verified by automated tests, static analysis, or formal proof'
    examples:
      - 'Invariant checked by `cad check` pipeline'
      - 'Performance claim verified by benchmark suite'
      - 'Schema compliance verified by validator'
    decay_rate: low
    trust_score: 0.95 - 1.00

  T4_EXPERT_AUTHORED:
    label: 'Expert Authored'
    description: 'Context written by domain expert with review'
    examples:
      - 'Architecture decision by lead engineer'
      - 'Security constraint by security team'
      - 'Business rule by product owner'
    decay_rate: moderate
    trust_score: 0.80 - 0.95

  T3_AGENT_OBSERVED:
    label: 'Agent Observed'
    description: 'Context directly observed by an agent during execution'
    examples:
      - 'Component exists at path X (agent verified by file check)'
      - 'Function returns Y for input Z (agent ran the code)'
      - 'Build succeeds with configuration C (agent ran the build)'
    decay_rate: moderate_to_high
    trust_score: 0.65 - 0.85

  T2_AGENT_INFERRED:
    label: 'Agent Inferred'
    description: 'Context derived by agent reasoning, not directly observed'
    examples:
      - 'Module X likely depends on Y (inferred from import analysis)'
      - 'Performance should improve with caching (inferred from patterns)'
      - 'This constraint likely applies to all endpoints (generalized)'
    decay_rate: high
    trust_score: 0.40 - 0.70

  T1_UNVERIFIED:
    label: 'Unverified'
    description: 'Context from unknown or untrusted sources'
    examples:
      - 'Comment in code with no attribution'
      - 'Context with expired review date'
      - 'Transferred from external system without validation'
    decay_rate: very_high
    trust_score: 0.10 - 0.45
```

### Trust Score Computation

```
trust_score(CU) = base_trust(source_level)
                  × recency_factor(age, decay_rate)
                  × verification_factor(verification_chain)
                  × corroboration_factor(supporting_evidence)

Where:
  base_trust: Initial trust from source classification
  recency_factor: exp(-decay_rate × age_since_last_review)
  verification_factor: 1.0 if verified, 0.7 if partially verified, 0.4 if unverified
  corroboration_factor: min(1.0, 0.6 + 0.1 × corroborating_sources)
```

---

## Verification Chains

### Definition

A verification chain is a traceable path from a context claim to its supporting evidence.

```yaml
VERIFICATION_CHAIN:
  claim: '<the context unit statement>'
  evidence_links:
    - type: 'test_result'
      reference: 'test/contextStore.test.ts:L42'
      last_run: '<timestamp>'
      result: 'pass'
    - type: 'code_analysis'
      reference: 'src/context-engine/retrieval.ts:L128'
      analysis: 'Function implements claimed behavior'
    - type: 'expert_review'
      reviewer: '<who>'
      review_date: '<when>'
      conclusion: 'Claim is accurate'
  chain_strength: 'strong | moderate | weak | broken'
```

### Chain Strength Classification

```yaml
CHAIN_STRENGTH:
  strong:
    criteria:
      - At least one automated verification exists
      - Verification ran within last decay half-life
      - No contradicting evidence
    trust_multiplier: 1.0

  moderate:
    criteria:
      - Expert review exists but no automated verification
      - OR automated verification exists but is older than half-life
    trust_multiplier: 0.7

  weak:
    criteria:
      - Only agent inference supports the claim
      - No independent corroboration
    trust_multiplier: 0.4

  broken:
    criteria:
      - Evidence links are missing, expired, or contradicted
      - Referenced tests no longer pass
      - Referenced code has changed since verification
    trust_multiplier: 0.1
```

### Chain Maintenance Protocol

```
CHAIN_MAINTENANCE:
  on_context_creation:
    REQUIRE: At least one evidence link
    CLASSIFY: Initial chain strength
    RECORD: Creation timestamp and source

  on_code_change:
    FOR each affected context unit:
      CHECK: Are evidence links still valid?
      IF broken:
        DOWNGRADE: Chain strength
        FLAG: For re-verification

  on_review:
    UPDATE: Review timestamp
    RE-EVALUATE: All evidence links
    UPGRADE/DOWNGRADE: Chain strength accordingly
```

---

## Confidence Propagation

### Problem

When context units reference each other (`related: [CTX-###]`), trust must propagate through the graph. A decision built on untrusted context inherits that uncertainty.

### Propagation Rules

```yaml
CONFIDENCE_PROPAGATION:
  direct_reference:
    rule: 'Trust of composite ≤ min(trust of components)'
    example: 'Decision based on CTX-001 (T5) and CTX-002 (T2) → composite trust ≤ T2'

  independent_corroboration:
    rule: 'Trust increases when independently sourced units agree'
    formula: 'combined_trust = 1 - ∏(1 - trust_i) for independent sources'
    example: 'Three independent T3 sources (0.75 each): 1 - (0.25)³ = 0.984'

  inferential_chain:
    rule: 'Trust decreases with each inference step'
    formula: 'chain_trust = trust_base × inference_discount^steps'
    inference_discount: 0.85
    example: 'T4 base (0.9) through 3 inference steps: 0.9 × 0.85³ = 0.55'

  contradiction:
    rule: 'Contradicting context reduces trust of both units'
    formula: 'contested_trust = original_trust × 0.5'
    action: 'Flag for explicit resolution'
```

### Propagation Graph Visualization

```
CTX-001 (T5: 0.98) ──related──→ CTX-004 (T3: 0.72)
    │                                │
    ├──supports──→ DEC-003           ├──inferred──→ CTX-007 (T2: 0.61)
    │              (trust: 0.72)     │              (trust: 0.72 × 0.85 = 0.52)
    │                                │
CTX-002 (T4: 0.88) ──contradicts──→ CTX-005 (T3: 0.72)
    │                                (contested: 0.36)
    │
    └──supports──→ INV-001 (trust: 0.88, verified ✓ → 0.95)
```

---

## Trust-Aware Decision Making

### Decision Trust Threshold

```yaml
DECISION_THRESHOLDS:
  safety_critical:
    minimum_trust: 0.90
    required_chain: strong
    action_on_insufficient: 'BLOCK decision until trust raised'
    examples:
      - 'Delete production data'
      - 'Modify security constraints'
      - 'Change authentication flow'

  standard_development:
    minimum_trust: 0.65
    required_chain: moderate
    action_on_insufficient: 'WARN and require explicit override'
    examples:
      - 'Add new component'
      - 'Modify API contract'
      - 'Refactor module'

  exploratory:
    minimum_trust: 0.40
    required_chain: weak
    action_on_insufficient: 'LOG and proceed with monitoring'
    examples:
      - 'Prototype new feature'
      - 'Experiment with approach'
      - 'Explore alternative design'
```

### Trust-Based Retrieval Filtering

```
TRUST_FILTERED_RETRIEVAL:
  standard_package:
    filter: trust_score >= 0.65
    sort: relevance_score × trust_score (descending)

  high_trust_package:
    filter: trust_score >= 0.90 AND chain_strength IN (strong)
    sort: relevance_score (descending)

  comprehensive_package:
    filter: trust_score >= 0.40
    annotate: Include trust_score and chain_strength in output
    sort: relevance_score (descending)
```

---

## Trust Decay Model

### Decay Dynamics

```
trust_decay(CU, t) = base_trust(CU) × exp(-λ(source_type) × Δt)

Where:
  Δt = time since last verification or review
  λ(T5_VERIFIED) = 0.01 per day  (half-life ≈ 69 days)
  λ(T4_EXPERT) = 0.03 per day    (half-life ≈ 23 days)
  λ(T3_OBSERVED) = 0.05 per day  (half-life ≈ 14 days)
  λ(T2_INFERRED) = 0.10 per day  (half-life ≈ 7 days)
  λ(T1_UNVERIFIED) = 0.20 per day (half-life ≈ 3.5 days)
```

### Domain-Adjusted Decay

```yaml
DOMAIN_DECAY_MULTIPLIERS:
  rapidly_evolving:
    examples: 'UI components, API contracts, feature flags'
    decay_multiplier: 2.0

  moderately_evolving:
    examples: 'Business logic, data models, integrations'
    decay_multiplier: 1.0

  slowly_evolving:
    examples: 'Architecture decisions, security policies, compliance rules'
    decay_multiplier: 0.5

  near_static:
    examples: 'Mathematical invariants, physical constraints, protocol specs'
    decay_multiplier: 0.1
```

### Decay Alert Thresholds

```
DECAY_ALERTS:
  warning:
    threshold: trust_score drops below decision_threshold + 0.15
    action: "Schedule review within next iteration"

  critical:
    threshold: trust_score drops below decision_threshold
    action: "Flag context as unreliable; require re-verification before use"

  expired:
    threshold: trust_score drops below 0.20
    action: "Quarantine context unit; exclude from retrieval by default"
```

---

## Verification Strategies

### Automated Verification

```yaml
AUTOMATED_VERIFICATION:
  test_linkage:
    mechanism: 'Link context claims to test assertions'
    trust_uplift: 'T2 → T5 (if test passes)'
    maintenance: 'Trust degrades if linked test is modified or removed'

  static_analysis:
    mechanism: 'Verify code structure claims via AST analysis'
    trust_uplift: 'T2 → T3 or T4'
    limitations: 'Cannot verify behavioral claims'

  runtime_monitoring:
    mechanism: 'Verify performance/behavior claims via production metrics'
    trust_uplift: 'T3 → T5 (with continuous pass)'
    maintenance: 'Must re-evaluate if system load changes significantly'
```

### Human Verification

```yaml
HUMAN_VERIFICATION:
  expert_review:
    mechanism: 'Domain expert validates context claim'
    trust_uplift: 'T1/T2 → T4'
    cadence: 'On creation + periodic review'

  peer_review:
    mechanism: 'Another developer validates via code review'
    trust_uplift: 'T2 → T3'
    cadence: 'During pull request review'
```

### Agent Self-Verification

```yaml
AGENT_SELF_VERIFICATION:
  re-observation:
    mechanism: 'Agent re-runs observation that generated context'
    trust_uplift: 'Maintains T3, prevents decay'
    cadence: 'On access if older than half-life'

  cross_check:
    mechanism: 'Agent verifies claim using independent method'
    trust_uplift: 'T2 → T3 (with independent confirmation)'
    limitation: "Agent's independent check may have correlated errors"
```

---

## Metrics

```yaml
TRUST_METRICS:
  store_trust_distribution:
    formula: 'histogram of trust_scores across all context units'
    healthy_state: 'Right-skewed (most units high trust)'

  weighted_store_trust:
    formula: 'Σ(trust_score × retrieval_frequency) / Σ(retrieval_frequency)'
    target: '> 0.80'

  broken_chain_rate:
    formula: 'broken_chains / total_chains'
    target: '< 0.05'

  trust_uplift_rate:
    formula: 'units_with_improved_trust / total_units_reviewed'
    target: '> 0.30 (reviews should improve trust)'

  decay_alert_rate:
    formula: 'alerts_generated / total_units'
    target: '< 0.10'
```

---

## Experimental Proposals

### 1) Trust-Aware vs Trust-Blind Decision Quality

Compare agent decision quality when:

- Context is provided without trust annotations (blind)
- Context is provided with trust scores and chain strength (aware)

Measurements: error_rate, constraint_violation_rate, decision_confidence_correlation

### 2) Decay Rate Calibration

Measure actual context staleness rates across different domains and source types. Compare against the theoretical decay curves above.

Measurements: predicted_trust vs actual_accuracy, domain_specific_half_lives

### 3) Verification Chain ROI

Measure the cost of maintaining verification chains against the benefit in decision quality.

Measurements: verification_time, decision_quality_uplift, false_trust_rate

---

## Research Questions

1. Can agents learn to assess their own context's trustworthiness?
2. What is the minimum verification overhead that meaningfully improves decisions?
3. How should trust propagation handle circular context references?
4. Can trust scores be calibrated from historical decision outcomes?
5. What is the optimal review cadence per trust level and domain?

---

## Connection to Existing Framework

This document extends:

- **Context value and decay** → adds source-aware trust dimensions to decay
- **Context fundamentals** → refines "high-signal" to include trust as a signal quality axis
- **Registries** → verification chains as a new registry-linked metadata layer
- **Protocols** → trust verification as a pre-action protocol step

---

_Trusted context enables confident action. Untrusted context enables confident mistakes._
