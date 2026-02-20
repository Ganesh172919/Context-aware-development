# Context Conflict Resolution Protocol

## Purpose

This protocol defines the concrete, step-by-step process for resolving conflicts between context units. While the goal-context interaction framework describes high-level principles, this protocol specifies the exact procedure an agent (or human operator) must follow when context units contradict each other.

---

## When This Protocol Applies

```yaml
ACTIVATION_TRIGGERS:
  - Two or more context units make contradictory claims within overlapping scope
  - A new context unit contradicts an existing one during capture
  - Retrieval returns conflicting units in the same package
  - `cad check` or `cad ctx doctor` reports context inconsistency
  - Agent detects conflicting guidance during pre-action loading
```

---

## Resolution Procedure

### Phase 1: Detection and Classification

```
STEP 1.1: Identify the conflicting units
  Input: Alert from retrieval, doctor, check, or agent reasoning
  Output: Set of conflicting pairs {(CU_a, CU_b), ...}

STEP 1.2: Classify the conflict type
  FOR each pair (CU_a, CU_b):
    IF statements are logically opposite:
      type = DIRECT_CONTRADICTION
    ELSE IF one is a constraint and the other violates it:
      type = CONSTRAINT_VIOLATION
    ELSE IF one is broader-scoped than the other:
      type = SCOPE_OVERLAP
    ELSE IF both were valid at different times:
      type = TEMPORAL_CONFLICT
    ELSE IF both are valid constraints that cannot coexist:
      type = PRIORITY_CONFLICT
    ELSE:
      type = AMBIGUOUS (requires human classification)

STEP 1.3: Assess severity
  severity = max(
    impact_if_CU_a_wrong × trust(CU_a),
    impact_if_CU_b_wrong × trust(CU_b)
  )

  IF severity > CRITICAL_THRESHOLD:
    HALT affected decisions until resolution
  ELSE:
    PROCEED with caution; document uncertainty
```

### Phase 2: Evidence Gathering

```
STEP 2.1: Load verification chains for both units
  chain_a = get_verification_chain(CU_a)
  chain_b = get_verification_chain(CU_b)

STEP 2.2: Compare trust scores
  trust_a = compute_trust(CU_a)  // Includes decay
  trust_b = compute_trust(CU_b)  // Includes decay

STEP 2.3: Check for supersession
  IF CU_a.supersedes ∋ CU_b.id:
    CANDIDATE_RESOLUTION = keep CU_a, archive CU_b
  ELSE IF CU_b.supersedes ∋ CU_a.id:
    CANDIDATE_RESOLUTION = keep CU_b, archive CU_a

STEP 2.4: Gather corroborating evidence
  evidence_for_a = find_supporting_context(CU_a)
  evidence_for_b = find_supporting_context(CU_b)

  // Also check code state
  code_supports_a = verify_against_code(CU_a)
  code_supports_b = verify_against_code(CU_b)
```

### Phase 3: Resolution Decision

```
STEP 3.1: Apply resolution rules by conflict type

CASE DIRECT_CONTRADICTION:
  IF supersession exists:
    KEEP superseding unit, ARCHIVE superseded
  ELSE IF trust_a > trust_b + EPSILON:
    KEEP CU_a, FLAG CU_b for review
  ELSE IF trust_b > trust_a + EPSILON:
    KEEP CU_b, FLAG CU_a for review
  ELSE IF code_supports_a AND NOT code_supports_b:
    KEEP CU_a, UPDATE CU_b to match reality
  ELSE IF code_supports_b AND NOT code_supports_a:
    KEEP CU_b, UPDATE CU_a to match reality
  ELSE:
    KEEP most recent, ESCALATE for human review

CASE CONSTRAINT_VIOLATION:
  IF CU_constraint is verified (T5):
    KEEP constraint, FLAG violating unit for revision
  ELSE:
    REVIEW constraint validity, then re-evaluate

CASE SCOPE_OVERLAP:
  KEEP both units
  ANNOTATE: narrow-scope unit takes precedence within its scope
  VERIFY: no ambiguity in scope boundaries

CASE TEMPORAL_CONFLICT:
  IF both have verification chains:
    KEEP most recently verified
    ARCHIVE older with supersession link
  ELSE:
    KEEP most recently reviewed
    FLAG for verification

CASE PRIORITY_CONFLICT:
  APPLY priority hierarchy from goal system
  IF priority resolves conflict:
    KEEP higher-priority constraint
    RECORD tradeoff (what was sacrificed)
  ELSE (equal priority):
    ESCALATE to human decision
    HALT affected work until resolved

CASE AMBIGUOUS:
  ALWAYS escalate to human
  PROVIDE: Both units, evidence, trust scores, candidate resolutions
  WAIT for human decision before proceeding
```

### Phase 4: Resolution Execution

```
STEP 4.1: Execute the resolution
  IF resolution = KEEP_A:
    archive(CU_b, reason="conflict resolution", superseded_by=CU_a.id)
    IF CU_b had dependents:
      FOR each dependent:
        CHECK if dependent is still valid without CU_b
        FLAG if dependent needs update

  IF resolution = KEEP_BOTH_WITH_SCOPE:
    add_annotation(CU_a, "precedence: yields to CU_b in scope X")
    add_annotation(CU_b, "precedence: overrides CU_a in scope X")

  IF resolution = MERGE:
    CU_merged = merge_units(CU_a, CU_b)
    archive(CU_a, reason="merged into CU_merged")
    archive(CU_b, reason="merged into CU_merged")
    add(CU_merged)

  IF resolution = ESCALATE:
    create_escalation_record(CU_a, CU_b, evidence, candidate_resolutions)
    BLOCK affected decisions
    WAIT for human resolution

STEP 4.2: Update related structures
  - Update related links on affected context units
  - Re-validate affected goals (missing related_context?)
  - Re-validate affected invariants
  - Re-generate context index

STEP 4.3: Record the resolution
  decision_record:
    type: "conflict_resolution"
    conflict: [CU_a.id, CU_b.id]
    conflict_type: "<type>"
    resolution: "<what was decided>"
    rationale: "<why>"
    evidence: "<supporting evidence>"
    affected_dependents: ["<list>"]
    timestamp: "<when>"
    resolver: "<agent_id or human>"
```

### Phase 5: Post-Resolution Verification

```
STEP 5.1: Verify resolution consistency
  RUN: cad check
  VERIFY: No new conflicts introduced
  VERIFY: No broken context links
  VERIFY: All affected goals still have valid related_context

STEP 5.2: Verify retrieval impact
  FOR each affected task type:
    RUN: cad ctx package --task "<task>" --format summary
    VERIFY: Package doesn't return archived units
    VERIFY: Package quality hasn't degraded

STEP 5.3: Update detection infrastructure
  IF conflict was not caught by existing checks:
    ADD contradiction detection rule for this conflict pattern
    ADD test case to conflict detection suite
```

---

## Special Cases

### Cascading Conflicts

```yaml
CASCADING_CONFLICTS:
  description: 'Resolving one conflict creates new conflicts'

  protocol: 1. Resolve conflicts in dependency order (resolve leaf conflicts first)
    2. After each resolution, re-check for new conflicts
    3. If cascade exceeds depth 3, HALT and escalate to human
    4. Record the full cascade chain for analysis

  prevention:
    - Maintain dependency graph for conflict detection
    - Prefer resolutions that minimize downstream impact
```

### Symmetric Conflicts (Equally Valid)

```yaml
SYMMETRIC_CONFLICTS:
  description: "Both units have equal trust, verification, and recency"

  protocol:
    1. Check if either unit has more corroborating evidence
    2. Check if either unit has broader support in decision history
    3. If still symmetric:
       - For constraints: choose the more conservative (safer) option
       - For decisions: choose the simpler (lower-risk) option
       - For invariants: keep both and add scope refinement
    4. ALWAYS record the symmetry and resolution rationale
```

### Multi-Way Conflicts (3+ Units)

```yaml
MULTI_WAY_CONFLICTS:
  description: "Three or more units conflict simultaneously"

  protocol:
    1. Decompose into pairwise conflicts
    2. Check for transitive resolution (if A beats B, and B beats C, A beats C)
    3. If pairwise resolution is consistent: apply transitively
    4. If pairwise resolution is inconsistent (cyclic): escalate to human
    5. Record decomposition and resolution order
```

---

## Conflict Prevention

### Pre-Capture Checks

```
BEFORE adding new context:
  candidates = search_context(new_unit.scope, new_unit.type)

  FOR each candidate:
    IF conflicts(candidate, new_unit):
      WARN: "New unit conflicts with {candidate.id}"
      OPTIONS:
        a. Supersede candidate (new replaces old)
        b. Narrow scope (make units non-overlapping)
        c. Abort capture (don't add conflicting unit)
        d. Merge (combine into single unit)
```

### Periodic Conflict Audits

```yaml
CONFLICT_AUDIT:
  frequency: 'Monthly or on major system changes'

  procedure: 1. Load all active context units
    2. Run pairwise conflict detection
    3. Report all detected conflicts with severity
    4. Resolve or document each conflict

  commands:
    - 'cad ctx doctor --conflicts --verbose'
    - 'cad check --full'
```

---

## Metrics

```yaml
CONFLICT_METRICS:
  conflict_rate:
    formula: 'detected_conflicts / total_context_units'
    target: '< 0.02 (2% of units involved in conflicts)'

  resolution_time:
    formula: 'mean(time_from_detection_to_resolution)'
    target: '< 1 iteration'

  escalation_rate:
    formula: 'human_escalations / total_conflicts'
    target: '< 0.15 (most conflicts should auto-resolve)'

  cascade_depth:
    formula: 'max(conflicts_caused_by_resolution)'
    target: '< 2'

  recurrence_rate:
    formula: 're_introduced_conflicts / total_resolutions'
    target: '0 (resolved conflicts should stay resolved)'
```

---

## Integration Points

```yaml
INTEGRATION:
  context_capture_protocol:
    hook: 'Pre-capture conflict check'
    action: 'Warn before adding conflicting context'

  retrieval_pipeline:
    hook: 'Package assembly'
    action: 'Detect and resolve conflicts within package'

  cad_check:
    hook: 'Repo health gate'
    action: 'Report unresolved conflicts as warnings or errors'

  context_composition_algebra:
    hook: 'Union and override operations'
    action: 'Apply formal conflict resolution rules'

  agent_trust_model:
    hook: 'Trust-based resolution'
    action: 'Use trust scores as primary resolver for direct contradictions'
```

---

## Connection to Existing Framework

This protocol operationalizes:

- **Goal-context interaction** → conflict resolution between goals and context
- **Context composition algebra** → resolution as a formal operation
- **Agent trust** → trust scores as resolution inputs
- **Failure taxonomy** → CF-5 (context contamination) prevention via conflict detection
- **Agent self-tracking** → conflict awareness as part of pre-action checks

---

_Conflict is not failure. Unresolved conflict is failure._
