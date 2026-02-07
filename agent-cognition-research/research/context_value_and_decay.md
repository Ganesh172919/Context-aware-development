# Context Value and Decay

## Purpose

This document models the value of stored context and the dynamics of decay.
It complements the research agenda with economic and temporal framing so
context can be treated as a managed asset rather than an ever-growing log.

---

## The Context Value Chain

```
Capture -> Compress -> Retrieve -> Act -> Update
```

### Capture

Transform observed facts and decisions into atomic context units.

### Compress

Remove redundancy and preserve decision-enabling signal.

### Retrieve

Load only the minimum viable context package for a decision.

### Act

Use context to reduce errors and improve alignment.

### Update

Revise or supersede context when intent or constraints change.

---

## Value Model

A simple utility model for a context unit (CU):

```
value(CU) = benefit(CU) - cost(CU)

benefit(CU) = decision_accuracy_delta * decision_impact
cost(CU) = retrieval_cost + maintenance_cost + confusion_cost
```

Where:

- decision_accuracy_delta: improvement in correctness due to CU
- decision_impact: magnitude of the decision outcome
- retrieval_cost: time/compute to find and process CU
- maintenance_cost: time to keep CU current
- confusion_cost: harm from incorrect or misleading CU

Interpretation:

- High-impact decisions justify higher context overhead.
- Low-impact decisions should use minimal context.

---

## Decay Model

Context becomes stale as the system changes. Model staleness as a function of age.

### Exponential Decay

```
stale_probability = 1 - exp(-lambda * age)
```

Where:

- age is time since last review
- lambda is the domain change rate

### Half-Life Approximation

```
half_life = ln(2) / lambda
```

Interpretation:

- Fast-changing domains have small half-life.
- Stable domains can tolerate longer review intervals.

---

## Cost-Benefit Heuristics

### Store When

- The decision is high impact
- The context is stable
- The context prevents regressions
- The context reduces repeated reasoning

### Do Not Store When

- Information is easily derivable
- It is transient debugging state
- It does not influence decisions

### Review Cadence Rules

- Critical invariants: review on change
- Architectural intent: review quarterly
- Operational constraints: review monthly

---

## Measurement Framework

### Primary Metrics

```
accuracy_uplift = (correct_with_context - correct_without_context)
retrieval_precision = relevant_retrieved / total_retrieved
retrieval_latency = time_to_first_relevant_unit
update_cost = time_spent_maintaining_context / total_time
staleness_rate = stale_units / retrieved_units
```

### Secondary Metrics

```
conflict_rate = conflicting_units / retrieved_units
redundancy_rate = duplicated_units / total_units
compression_gain = (units_before - units_after) / units_before
```

---

## Threats to Validity

### Internal Validity

- Instrumentation bias (context use not captured)
- Learning effects (agents improve regardless of context)

### External Validity

- Domain-specific change rates
- Agent architecture differences

### Construct Validity

- Mislabeling what counts as "relevant"
- Using output quality as a proxy for decision quality

### Conclusion Validity

- Small sample sizes
- Overfitting to a particular task set

---

## Expected Confounds

- Task difficulty variance
- Agent capability variance
- System maturity variance
- Uneven context budgets across tasks
- Human intervention effects

Mitigation:

- Stratify tasks by difficulty
- Use controlled baselines
- Fix context budgets per study

---

## Experimental Proposals

### 1) Value Curve Study

Measure accuracy uplift across increasing context sizes.

Expected result:

- Initial rapid gains
- Diminishing returns
- Decline after overload threshold

### 2) Decay Sensitivity Study

Compare performance with fresh vs stale context.

Expected result:

- Stale context increases error and correction time
- High decay rates require shorter review intervals

### 3) Maintenance Burden Study

Track total time spent on context upkeep vs quality gains.

Expected result:

- Maintenance is justified when decision impact is high
- For low-impact tasks, lean context wins

---

## Practical Implications

- Treat context as a portfolio, not a dump.
- Set explicit review intervals per context type.
- Use value and decay metrics to decide what to keep.
- Design retrieval to minimize confusion cost.

---

_Context has a lifecycle. Its value must exceed its cost, and its truth must be defended against time._
