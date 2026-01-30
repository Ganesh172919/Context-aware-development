# Component Registry

## Purpose

This registry tracks all components in the system:
- What exists
- What state it's in
- How it relates to other components
- When it was created/modified

**Agents must consult this registry before creating new components.**

---

## Registry Structure

### Component Entry Format

```yaml
COMPONENT_ENTRY:
  id: <unique identifier>
  name: <human-readable name>
  type: <component type>
  status: <current status>
  stability: <stability level>
  
  location:
    path: <file path or location>
    module: <containing module>
    
  purpose:
    description: <what this does>
    intent: <why this exists>
    
  interfaces:
    provides: [<what this exposes>]
    requires: [<what this depends on>]
    
  relationships:
    dependencies: [<components this depends on>]
    dependents: [<components that depend on this>]
    related: [<logically related components>]
    
  history:
    created: <timestamp>
    created_by: <iteration_id>
    last_modified: <timestamp>
    modification_count: <number>
    
  metadata:
    tags: [<relevant tags>]
    owner: <responsible entity>
    notes: <additional information>
```

---

## Component Types

```
COMPONENT_TYPES:
  
  structural:
    - module: Self-contained functional unit
    - service: Long-running process
    - library: Reusable code collection
    - interface: Contract definition
    
  data:
    - model: Data structure definition
    - schema: Data validation rules
    - store: Data persistence
    
  behavioral:
    - handler: Request/event processor
    - transformer: Data transformer
    - validator: Input validator
    - orchestrator: Workflow coordinator
    
  infrastructure:
    - config: Configuration
    - utility: Helper functions
    - adapter: External system bridge
```

---

## Status Definitions

```
STATUS_DEFINITIONS:
  
  proposed:
    description: "Planned but not implemented"
    can_depend_on: false
    
  in_development:
    description: "Being actively built"
    can_depend_on: false
    
  testing:
    description: "Implemented, being validated"
    can_depend_on: experimental_only
    
  active:
    description: "In production use"
    can_depend_on: true
    
  deprecated:
    description: "Scheduled for removal"
    can_depend_on: false
    new_dependencies_blocked: true
    
  archived:
    description: "Removed from active use"
    can_depend_on: false
```

---

## Stability Levels

```
STABILITY_LEVELS:
  
  experimental:
    description: "May change significantly"
    semantic_versioning: false
    breaking_changes_allowed: true
    
  alpha:
    description: "Feature incomplete, interface unstable"
    semantic_versioning: false
    breaking_changes_allowed: true
    
  beta:
    description: "Feature complete, interface stabilizing"
    semantic_versioning: true
    breaking_changes_allowed: minor_versions_only
    
  stable:
    description: "Production ready, interface frozen"
    semantic_versioning: true
    breaking_changes_allowed: major_versions_only
    
  frozen:
    description: "No changes expected"
    semantic_versioning: true
    breaking_changes_allowed: never
```

---

## Current Registry

> **Note**: This section contains actual component entries.
> Agents should update this section as components are created/modified.

### Active Components

```yaml
# Example entry - replace with actual components

- id: COMP-001
  name: Agent Cognition Research Framework
  type: structural/module
  status: active
  stability: alpha
  
  location:
    path: /agent-cognition-research/
    module: root
    
  purpose:
    description: Research infrastructure for agent cognition
    intent: Enable agents to maintain continuity and context awareness
    
  interfaces:
    provides:
      - Context definition framework
      - Goal system specification
      - Self-tracking protocols
      - Iterative memory structures
    requires: []
    
  relationships:
    dependencies: []
    dependents: []
    related: []
    
  history:
    created: 2024-01-01
    created_by: INIT-001
    last_modified: 2024-01-01
    modification_count: 1
    
  metadata:
    tags: [research, cognition, infrastructure]
    owner: project
    notes: Initial creation
```

### Proposed Components

```yaml
# Components that are planned but not yet built
# Add entries here when planning new components
```

### Deprecated Components

```yaml
# Components scheduled for removal
# Include migration path and removal date
```

---

## Registry Operations

### Adding a Component

```
ADD_COMPONENT_PROTOCOL:
  
  1. VERIFY component doesn't already exist:
     existing = registry.find_by_name(name)
     IF existing: HALT "Component already exists"
     
  2. VERIFY component type is valid:
     IF type NOT IN COMPONENT_TYPES: HALT "Invalid type"
     
  3. CREATE entry with all required fields
  
  4. ESTABLISH relationships:
     FOR each dependency:
       VERIFY dependency.exists
       ADD to dependency.dependents
       
  5. COMMIT to registry
  
  6. LOG: "Component {id} added"
```

### Modifying a Component

```
MODIFY_COMPONENT_PROTOCOL:
  
  1. LOAD existing entry
  
  2. IF status change:
     VALIDATE status_transition(old, new)
     IF stability = stable AND change is breaking:
       REQUIRE explicit acknowledgment
       
  3. IF relationship change:
     UPDATE all affected components
     
  4. UPDATE last_modified
  5. INCREMENT modification_count
  6. COMMIT changes
  7. LOG: "Component {id} modified"
```

### Removing a Component

```
REMOVE_COMPONENT_PROTOCOL:
  
  1. VERIFY no active dependents:
     IF dependents.filter(status=active).not_empty:
       HALT "Cannot remove: active dependents exist"
       
  2. MARK as deprecated (not immediate deletion)
  
  3. SET deprecation_date and removal_date
  
  4. NOTIFY dependents of upcoming removal
  
  5. AFTER removal_date:
     ARCHIVE component entry
     REMOVE from active registry
```

### Querying the Registry

```
QUERY_OPERATIONS:
  
  find_by_id(id) → Component
  find_by_name(name) → Component
  find_by_type(type) → [Component]
  find_by_status(status) → [Component]
  find_by_stability(stability) → [Component]
  find_by_tag(tag) → [Component]
  
  get_dependencies(component) → [Component]
  get_dependents(component) → [Component]
  get_related(component) → [Component]
  
  search(query) → [Component]  # Full-text search
```

---

## Integrity Rules

```
REGISTRY_INVARIANTS:
  
  1. ID Uniqueness:
     ∀ c1, c2 ∈ Registry: c1.id ≠ c2.id
     
  2. Dependency Validity:
     ∀ c ∈ Registry, d ∈ c.dependencies:
       d ∈ Registry AND d.status ∈ {active, testing, in_development}
       
  3. Stability Dependency:
     ∀ c ∈ Registry, d ∈ c.dependencies:
       IF c.stability = stable THEN d.stability ∈ {stable, frozen}
       
  4. No Orphan References:
     ∀ reference in Registry: target.exists
     
  5. Bidirectional Relationships:
     ∀ c1, c2: c1 ∈ c2.dependencies ↔ c2 ∈ c1.dependents
```

---

## Visualization

### Dependency Graph

```
Generate with:
  FOR each component:
    node(component.id, component.name)
    FOR each dependency:
      edge(component.id, dependency.id)
```

### Status Overview

```
Generate with:
  status_counts = GROUP components BY status
  DISPLAY as table or chart
```

### Stability Distribution

```
Generate with:
  stability_counts = GROUP components BY stability
  DISPLAY as table or chart
```

---

## Research Considerations

1. What metadata best supports agent reasoning?
2. How to handle cross-system component references?
3. Optimal granularity for component definition?
4. How to detect implicit dependencies?
5. Best practices for registry maintenance?

---

*A component not in the registry might as well not exist. An agent that doesn't check the registry might rebuild what already exists.*
