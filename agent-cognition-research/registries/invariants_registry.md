# Invariants Registry

## Purpose

This registry tracks all system invariants:
- What must never break
- Why each invariant exists
- How to verify each invariant
- What happens when violated

**Agents must check relevant invariants before any modification.**

---

## Invariant Definition

```
INVARIANT:
  A condition that must always be true for the system to function correctly.
  
  Characteristics:
    - Non-negotiable: Cannot be violated under any circumstance
    - Verifiable: Can be checked programmatically or procedurally
    - Stable: Rarely changes
    - Consequential: Violation causes significant harm
```

---

## Invariant Categories

### Functional Invariants
Conditions necessary for correct behavior

```yaml
FUNCTIONAL_INVARIANT:
  category: functional
  subcategories:
    - correctness: Output must be correct
    - completeness: All required operations must exist
    - consistency: Data must be consistent
    - ordering: Operations must follow required sequence
```

### Safety Invariants
Conditions necessary to prevent harm

```yaml
SAFETY_INVARIANT:
  category: safety
  subcategories:
    - security: No unauthorized access
    - data_protection: Sensitive data protected
    - error_handling: Failures handled gracefully
    - resource_limits: Resources bounded
```

### Performance Invariants
Conditions necessary for acceptable performance

```yaml
PERFORMANCE_INVARIANT:
  category: performance
  subcategories:
    - latency: Response time limits
    - throughput: Capacity requirements
    - resource_usage: Memory/CPU limits
    - scalability: Growth handling
```

### Architectural Invariants
Conditions necessary to maintain system structure

```yaml
ARCHITECTURAL_INVARIANT:
  category: architectural
  subcategories:
    - separation: Module boundaries
    - coupling: Dependency rules
    - layering: Architectural layers
    - patterns: Design pattern compliance
```

### Business Invariants
Conditions necessary for business requirements

```yaml
BUSINESS_INVARIANT:
  category: business
  subcategories:
    - compliance: Regulatory requirements
    - policy: Business rules
    - contracts: API contracts
    - compatibility: Backward compatibility
```

---

## Invariant Entry Format

```yaml
INVARIANT_ENTRY:
  id: <unique identifier>
  name: <short descriptive name>
  category: <functional|safety|performance|architectural|business>
  subcategory: <specific subcategory>
  
  statement:
    formal: <precise statement of what must be true>
    informal: <human-readable explanation>
    
  scope:
    components: [<affected components>]
    operations: [<affected operations>]
    
  verification:
    method: <how to check>
    automated: <true|false>
    frequency: <how often to verify>
    tool: <verification tool if any>
    
  violation:
    detection: <how violations are detected>
    consequence: <what happens if violated>
    severity: <critical|high|medium|low>
    recovery: <how to recover from violation>
    
  rationale:
    why: <why this invariant exists>
    origin: <where this requirement came from>
    
  history:
    created: <timestamp>
    created_by: <iteration or decision>
    last_verified: <timestamp>
    verification_count: <number>
    
  metadata:
    tags: [<relevant tags>]
    related_invariants: [<related invariant ids>]
    exceptions: [<any known exceptions>]
```

---

## Current Invariants

> Tooling note: `cad` prefers the `invariants-current` CAD markers around the YAML list and falls back to this heading.  
> Keep both marker comments and a stable heading for compatibility with older tooling.

### Core Research Infrastructure Invariants

<!-- CAD:BEGIN invariants-current -->
```yaml
- id: INV-001
  name: Context Signal Density
  category: functional
  subcategory: correctness
  
  statement:
    formal: "All context entries must have signal_density > 0.5"
    informal: "Context must be useful, not bloated"
    
  scope:
    components: [context_fundamentals, all_context_entries]
    operations: [add_context, update_context]
    
  verification:
    method: "Calculate decision_enabling_content / total_content"
    automated: false
    frequency: on_context_update
    
  violation:
    detection: "Review identifies low-value context"
    consequence: "Context becomes noise, not signal"
    severity: medium
    recovery: "Compress or remove low-value content"
    
  rationale:
    why: "High-density context enables faster, better decisions"
    origin: "Core research principle"
    
  history:
    created: 2024-01-01
    created_by: INIT-001
    last_verified: 2024-01-01
    verification_count: 1

- id: INV-002
  name: Goal Hierarchy Consistency
  category: functional
  subcategory: consistency
  
  statement:
    formal: "∀ goal ∈ secondary_goals: goal.serves(primary_goal)"
    informal: "All secondary goals must support the primary goal"
    
  scope:
    components: [goal_system]
    operations: [add_goal, modify_goal]
    
  verification:
    method: "Trace each goal to primary goal"
    automated: false
    frequency: on_goal_change
    
  violation:
    detection: "Goal without clear connection to primary"
    consequence: "Effort wasted on unaligned activities"
    severity: high
    recovery: "Realign or remove orphaned goals"
    
  rationale:
    why: "Goal hierarchy ensures coordinated effort"
    origin: "Core research principle"

- id: INV-003
  name: Registry Completeness
  category: architectural
  subcategory: completeness
  
  statement:
    formal: "∀ component ∈ system: component ∈ component_registry"
    informal: "All components must be registered"
    
  scope:
    components: [component_registry]
    operations: [create_component]
    
  verification:
    method: "Compare actual components to registry"
    automated: false
    frequency: periodic
    
  violation:
    detection: "Component exists but isn't registered"
    consequence: "Agents may duplicate components"
    severity: medium
    recovery: "Register the missing component"
    
  rationale:
    why: "Registry is authoritative source for component existence"
    origin: "Self-tracking requirements"

- id: INV-004
  name: Decision Traceability
  category: functional
  subcategory: completeness
  
  statement:
    formal: "∀ significant_change: ∃ decision_record"
    informal: "All significant changes must have documented decisions"
    
  scope:
    components: [decision_history]
    operations: [make_change]
    
  verification:
    method: "Trace changes to decisions"
    automated: false
    frequency: on_change
    
  violation:
    detection: "Change without decision record"
    consequence: "Cannot understand why system is this way"
    severity: medium
    recovery: "Retrospectively document decision"
    
  rationale:
    why: "Decisions explain system evolution"
    origin: "Iterative memory requirements"

- id: INV-005
  name: Invariant Self-Reference
  category: architectural
  subcategory: consistency
  
  statement:
    formal: "This invariants registry must follow its own format"
    informal: "Invariants must be properly structured"
    
  scope:
    components: [invariants_registry]
    operations: [add_invariant, modify_invariant]
    
  verification:
    method: "Validate against entry format schema"
    automated: true
    frequency: on_update
    
  violation:
    detection: "Entry doesn't match schema"
    consequence: "Agents can't parse invariants"
    severity: high
    recovery: "Fix entry format"
    
  rationale:
    why: "Structured data enables machine processing"
    origin: "Agent-parsable requirement"
```
<!-- CAD:END invariants-current -->

---

## Learning Notes (Added)

### Safe editing rules

The “Current Invariants” list is machine-parsed:

- tooling prefers the `invariants-current` CAD marker block,
- and extracts the first `yaml` code fence inside it.

To avoid breaking parsing:
- keep marker comments stable,
- keep the `## Current Invariants` heading stable (fallback),
- and do not insert additional `yaml` fences inside the marker block above the list.

### Recommended workflow (draft files + CLI)

```powershell
node dist/cli.js inv add --from docs/examples/invariant.yml
node dist/cli.js inv validate
node dist/cli.js check
```

### Practical note: invariants should be enforceable when possible

If an invariant is important enough to be “non-negotiable”, try to attach a mechanical verification path:

- a `cad check` sub-check,
- a unit/integration test under `test/`,
- or a docs/retrieval regression gate.

## Invariant Operations

### Adding an Invariant

```
ADD_INVARIANT_PROTOCOL:
  
  1. DEFINE the invariant clearly
     - Formal statement (precise)
     - Informal explanation (understandable)
  
  2. DETERMINE scope
     - Which components affected?
     - Which operations constrained?
  
  3. ESTABLISH verification
     - How will violations be detected?
     - Can this be automated?
     - How often should it be checked?
  
  4. DOCUMENT consequences
     - What breaks if violated?
     - How severe is that breakage?
     - How to recover?
  
  5. RECORD rationale
     - Why does this invariant exist?
     - What requirement does it serve?
  
  6. ADD to registry
  
  7. NOTIFY affected components
```

### Verifying Invariants

```
VERIFY_INVARIANTS_PROTOCOL:
  
  all_results = []
  
  FOR each invariant IN active_invariants:
    IF invariant.should_verify_now():
      result = invariant.verification.method()
      all_results.append({
        invariant: invariant.id,
        passed: result.success,
        details: result.details,
        timestamp: now()
      })
      UPDATE invariant.last_verified
      INCREMENT invariant.verification_count
  
  violations = all_results.filter(passed=false)
  IF violations.not_empty:
    FOR each violation IN violations:
      ALERT: "Invariant {violation.invariant} violated"
      INITIATE: violation.invariant.recovery
  
  RETURN all_results
```

### Modifying an Invariant

```
MODIFY_INVARIANT_PROTOCOL:
  
  1. DOCUMENT why modification is needed
  
  2. ASSESS impact
     - What depends on current invariant?
     - Will modification break anything?
  
  3. IF relaxing invariant:
     - Verify nothing relies on stricter version
     - Document what was sacrificed
  
  4. IF tightening invariant:
     - Verify all current components comply
     - Plan remediation for non-compliant
  
  5. UPDATE registry entry
  
  6. ADD to decision history
  
  7. REVERIFY affected components
```

### Removing an Invariant

```
REMOVE_INVARIANT_PROTOCOL:
  
  WARNING: Invariants should rarely be removed
  
  1. DOCUMENT strong justification for removal
  
  2. VERIFY no component depends on this invariant
  
  3. ASSESS risks of removal
  
  4. GET explicit approval (this is serious)
  
  5. ARCHIVE (don't delete) invariant entry
  
  6. MONITOR for issues that invariant was preventing
```

---

## Invariant Verification Schedule

```yaml
VERIFICATION_SCHEDULE:
  
  continuous:
    # Checked on every relevant operation
    - INV-005: Invariant Self-Reference
    
  on_change:
    # Checked when affected components change
    - INV-001: Context Signal Density
    - INV-002: Goal Hierarchy Consistency
    - INV-004: Decision Traceability
    
  periodic:
    # Checked on regular schedule
    frequency: weekly
    invariants:
      - INV-003: Registry Completeness
```

---

## Severity Classification

```yaml
SEVERITY_LEVELS:
  
  critical:
    description: "System non-functional"
    response_time: immediate
    notification: all_stakeholders
    examples:
      - Security breaches
      - Data corruption
      - Complete failure
      
  high:
    description: "Major functionality impaired"
    response_time: hours
    notification: relevant_stakeholders
    examples:
      - Key features broken
      - Performance severely degraded
      - Goal alignment broken
      
  medium:
    description: "Functionality degraded"
    response_time: days
    notification: responsible_owner
    examples:
      - Non-critical features broken
      - Suboptimal behavior
      - Incomplete tracking
      
  low:
    description: "Minor issue"
    response_time: weeks
    notification: log_only
    examples:
      - Cosmetic issues
      - Minor inconsistencies
      - Best practice violations
```

---

## Research Considerations

1. How to balance invariant strictness vs flexibility?
2. Can agents learn to identify implicit invariants?
3. What is optimal verification frequency?
4. How to handle invariant conflicts?
5. Can invariants be probabilistically verified?

---

*An invariant is a promise to the future. Break it, and you break what depends on it.*

