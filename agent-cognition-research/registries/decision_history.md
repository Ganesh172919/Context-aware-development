# Decision History

## Purpose

This registry tracks significant decisions made during system evolution:
- What was decided
- Why it was decided
- What alternatives were rejected
- What context existed at decision time

**Agents should consult this history before making similar decisions.**

---

## Decision Types

```yaml
DECISION_TYPES:
  
  architectural:
    description: "System structure decisions"
    examples:
      - Component boundaries
      - Technology choices
      - Pattern selection
      - Integration approaches
      
  design:
    description: "Implementation approach decisions"
    examples:
      - Algorithm selection
      - Data structure choices
      - Interface design
      - Error handling strategy
      
  priority:
    description: "Resource allocation decisions"
    examples:
      - Feature prioritization
      - Technical debt handling
      - Performance vs features
      - Timeline adjustments
      
  scope:
    description: "Boundary decisions"
    examples:
      - Feature inclusion/exclusion
      - User segment targeting
      - Platform support
      - Integration depth
      
  process:
    description: "How work is done"
    examples:
      - Development workflow
      - Review processes
      - Testing strategies
      - Documentation standards
```

---

## Decision Entry Format

```yaml
DECISION_ENTRY:
  id: <unique identifier>
  title: <short descriptive title>
  type: <architectural|design|priority|scope|process>
  status: <proposed|decided|superseded|reversed>
  
  decision:
    statement: <what was decided>
    rationale: <why this decision>
    
  context:
    situation: <what prompted this decision>
    constraints: <what limited options>
    goals_active: [<goals this served>]
    system_state: <relevant system state at time>
    
  alternatives:
    - option: <alternative option>
      pros: [<advantages>]
      cons: [<disadvantages>]
      rejection_reason: <why not chosen>
      
  consequences:
    expected: [<anticipated outcomes>]
    actual: [<what actually happened>]  # Updated over time
    
  relationships:
    components_affected: [<affected components>]
    supersedes: <previous decision if any>
    superseded_by: <later decision if any>
    related_decisions: [<related decision ids>]
    
  timeline:
    proposed: <timestamp>
    decided: <timestamp>
    implemented: <timestamp>
    reviewed: <timestamp>  # When consequences were evaluated
    
  metadata:
    decision_maker: <who/what made decision>
    confidence: <high|medium|low>
    reversibility: <easy|moderate|difficult|irreversible>
    tags: [<relevant tags>]
```

---

## Current Decision History

### Foundational Decisions

```yaml
- id: DEC-001
  title: Create Agent Cognition Research Infrastructure
  type: architectural
  status: decided
  
  decision:
    statement: "Create a dedicated folder structure for agent cognition research that serves as persistent cognitive scaffold"
    rationale: "Agents need infrastructure to maintain context awareness, goal alignment, and system understanding across sessions"
    
  context:
    situation: "Agents forget context, rebuild unnecessarily, and lose alignment"
    constraints:
      - Must be agent-parsable
      - Must be human-readable
      - Must be maintainable
      - Must support research goals
    goals_active:
      - Enable agent continuity
      - Support context-aware development research
    system_state: "Empty repository, no existing infrastructure"
    
  alternatives:
    - option: "Use existing documentation formats"
      pros: [Familiar, existing tools]
      cons: [Not optimized for agents, low signal density]
      rejection_reason: "Need agent-specific structure"
      
    - option: "Build database-backed system"
      pros: [More queryable, better structure]
      cons: [More complex, harder to inspect, overkill for research]
      rejection_reason: "Markdown files sufficient for research phase"
      
  consequences:
    expected:
      - Agents can load context efficiently
      - Decisions are traceable
      - Goals are explicit
      - System state is trackable
    actual: []  # To be updated
    
  relationships:
    components_affected: [entire_repository]
    supersedes: null
    superseded_by: null
    related_decisions: []
    
  timeline:
    proposed: 2024-01-01
    decided: 2024-01-01
    implemented: 2024-01-01
    reviewed: null
    
  metadata:
    decision_maker: initial_agent
    confidence: high
    reversibility: moderate
    tags: [foundational, infrastructure, research]

- id: DEC-002
  title: Use Markdown for All Documentation
  type: design
  status: decided
  
  decision:
    statement: "Use Markdown format for all context, registry, and research documents"
    rationale: "Markdown is human-readable, version-controllable, and parsable by agents"
    
  context:
    situation: "Need to choose format for cognitive infrastructure"
    constraints:
      - Must be readable by humans and agents
      - Must be version controllable
      - Must support structured data
    goals_active:
      - Enable dual human-agent use
    system_state: "Deciding on file formats"
    
  alternatives:
    - option: "JSON/YAML only"
      pros: [More structured, easier parsing]
      cons: [Less readable for humans, harder to explain]
      rejection_reason: "Readability important for research documentation"
      
    - option: "Custom format"
      pros: [Optimized for use case]
      cons: [No tooling, learning curve, maintenance burden]
      rejection_reason: "Not worth the overhead"
      
  consequences:
    expected:
      - Easy editing and review
      - Git-friendly versioning
      - Adequate structure with YAML blocks
    actual: []
    
  relationships:
    components_affected: [all_documents]
    supersedes: null
    superseded_by: null
    related_decisions: [DEC-001]
    
  timeline:
    proposed: 2024-01-01
    decided: 2024-01-01
    implemented: 2024-01-01
    reviewed: null
    
  metadata:
    decision_maker: initial_agent
    confidence: high
    reversibility: moderate
    tags: [format, documentation]

- id: DEC-003
  title: Separate Core Concepts from Protocols
  type: architectural
  status: decided
  
  decision:
    statement: "Organize content into core-concepts (what), protocols (how), and registries (tracking)"
    rationale: "Separation of concerns enables focused loading and updates"
    
  context:
    situation: "Organizing the cognitive infrastructure"
    constraints:
      - Must minimize context loading
      - Must enable targeted updates
      - Must be navigable
    goals_active:
      - Efficient context retrieval
      - Modular updates
    system_state: "Planning folder structure"
    
  alternatives:
    - option: "Single document approach"
      pros: [Everything in one place]
      cons: [Too large, hard to update, wasteful loading]
      rejection_reason: "Violates context efficiency principle"
      
    - option: "By-topic organization"
      pros: [Topic-focused]
      cons: [Mixes concepts, protocols, and data]
      rejection_reason: "Mixing concerns makes updates harder"
      
  consequences:
    expected:
      - Agents load only what they need
      - Updates isolated to relevant files
      - Clear navigation
    actual: []
    
  relationships:
    components_affected: [folder_structure]
    supersedes: null
    superseded_by: null
    related_decisions: [DEC-001]
    
  timeline:
    proposed: 2024-01-01
    decided: 2024-01-01
    implemented: 2024-01-01
    reviewed: null
    
  metadata:
    decision_maker: initial_agent
    confidence: high
    reversibility: easy
    tags: [organization, structure]
```

---

## Decision Operations

### Recording a Decision

```
RECORD_DECISION_PROTOCOL:
  
  1. IDENTIFY the decision point
     - What needs to be decided?
     - Why now?
  
  2. GATHER context
     - What situation prompted this?
     - What constraints apply?
     - What goals are active?
  
  3. ENUMERATE alternatives
     - What options exist?
     - What are pros/cons of each?
  
  4. MAKE the decision
     - Which option selected?
     - Why this one?
  
  5. ANTICIPATE consequences
     - What should happen?
     - What could go wrong?
  
  6. RECORD in history
     - Complete all fields
     - Link to related decisions
  
  7. NOTIFY affected components
```

### Querying Decision History

```
QUERY_DECISIONS:
  
  find_by_id(id) → Decision
  find_by_type(type) → [Decision]
  find_by_component(component) → [Decision]
  find_by_tag(tag) → [Decision]
  
  find_similar(situation_description) → [Decision]
  find_superseding(decision_id) → Decision
  find_superseded(decision_id) → [Decision]
  
  get_active_for_area(area) → [Decision]
  get_chain(decision_id) → [Decision]  # Decision and all related
```

### Reviewing Decisions

```
REVIEW_DECISION_PROTOCOL:
  
  1. SELECT decision to review
  
  2. COMPARE expected vs actual consequences
  
  3. IF expectations_met:
     - CONFIRM decision validity
     - UPDATE actual consequences
  
  4. IF expectations_not_met:
     - ANALYZE why
     - CONSIDER if decision should be revisited
     - DOCUMENT learnings
  
  5. UPDATE reviewed timestamp
```

### Superseding a Decision

```
SUPERSEDE_DECISION_PROTOCOL:
  
  1. DOCUMENT why original decision needs changing
  
  2. CREATE new decision entry
     - Link to superseded decision
     - Explain what changed
  
  3. UPDATE original decision
     - Set status to superseded
     - Link to superseding decision
  
  4. UPDATE affected components
  
  5. VERIFY consistency
```

---

## Decision Patterns

### Recurring Decision Types

```yaml
DECISION_PATTERNS:
  
  build_vs_reuse:
    situation: "Need functionality that may exist"
    key_factors:
      - Existing solution fit
      - Customization needs
      - Maintenance burden
    typical_guidance: "Prefer reuse unless significant mismatch"
    
  performance_vs_simplicity:
    situation: "Can optimize but adds complexity"
    key_factors:
      - Actual performance requirement
      - Complexity cost
      - Maintenance impact
    typical_guidance: "Start simple, optimize when measured need"
    
  consistency_vs_optimization:
    situation: "Local optimization breaks consistency"
    key_factors:
      - Value of consistency
      - Value of optimization
      - Scope of inconsistency
    typical_guidance: "Prefer consistency unless optimization critical"
    
  abstraction_level:
    situation: "How abstract should this be?"
    key_factors:
      - Reuse likelihood
      - Complexity cost
      - Understanding burden
    typical_guidance: "Abstract when pattern emerges, not speculatively"
```

### Decision Quality Indicators

```yaml
QUALITY_INDICATORS:
  
  good_decision:
    - Clear statement of what was decided
    - Rationale explains why
    - Alternatives considered
    - Context documented
    - Consequences anticipated
    
  poor_decision:
    - Vague statement
    - No rationale
    - No alternatives
    - Missing context
    - No consequence thought
```

---

## Research Considerations

1. How should agents weigh historical decisions?
2. When should past decisions be reconsidered?
3. How to detect when context has changed enough to invalidate decisions?
4. Can agents learn decision patterns from history?
5. What makes a decision "significant" enough to record?

---

## Axioms

1. **Decisions shape systems**: Current state is the sum of past decisions
2. **Rationale outlasts implementation**: Why matters more than how
3. **Alternatives inform**: Rejected options explain chosen option
4. **Context enables judgment**: Decisions can only be evaluated in context
5. **History prevents repetition**: Recorded decisions prevent re-debate

---

*A decision without rationale is a mystery. A rationale without context is a judgment. Both together are wisdom.*
