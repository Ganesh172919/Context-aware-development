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

> Tooling note: `cad` prefers the `components-active` CAD markers around the YAML list and falls back to this heading.  
> Keep both marker comments and a stable heading for compatibility with older tooling.

<!-- CAD:BEGIN components-active -->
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

- id: COMP-002
  name: Context Engine (Local Store)
  type: structural/library
  status: active
  stability: alpha
  
  location:
    path: /src/context-engine/
    module: tooling
    
  purpose:
    description: File-backed context unit store with strict schema validation
    intent: Provide persistent, queryable memory for agents via Context/
    
  interfaces:
    provides:
      - ContextUnit schema validation
      - ContextStore CRUD operations
      - Index generation for Context/index.md
      - Budgeted context package retrieval (`cad ctx package`)
    requires:
      - Node.js filesystem
      
  relationships:
    dependencies: []
    dependents:
      - COMP-003
      - COMP-012
    related: []
    
  history:
    created: 2026-02-06
    created_by: DEC-004
    last_modified: 2026-02-06
    modification_count: 2
    
  metadata:
    tags: [tooling, context, storage, validation]
    owner: project
    notes: MVP local context store (schema + CRUD + indexing)

- id: COMP-003
  name: CAD CLI
  type: infrastructure/utility
  status: active
  stability: alpha
  
  location:
    path: /src/cli.ts
    module: tooling
    
  purpose:
    description: CLI for managing context, goals, and decision registries
    intent: Make registry CRUD + validation + indexing fast and repeatable
    
  interfaces:
    provides:
      - "`cad ctx` commands (list/get/search/semsearch/add/update/deprecate/validate/index/package)"
      - "`cad goal` commands (list/get/add/update/validate)"
      - "`cad decision` commands (list/get/add/validate)"
      - "`cad inv` commands (list/get/validate/check)"
      - "`cad comp` commands (list/get/search/add/update/validate)"
      - "`cad iter` commands (list/get/start/end/add/validate/index)"
      - "`cad metrics` command (local analytics / health summary)"
      - "`cad bundle` commands (export/import portable registry bundle)"
      - "`cad cloud` commands (sync bundles + upload product metrics)"
    requires:
      - COMP-002
      - COMP-004
      - COMP-005
      - COMP-006
      - COMP-007
      - COMP-008
      - COMP-010
      - COMP-011
      - COMP-013
      - COMP-015
      - COMP-016
      - COMP-017
      - COMP-018
      - COMP-019
      - COMP-020
      - COMP-021
      
  relationships:
    dependencies:
      - COMP-002
      - COMP-004
      - COMP-005
      - COMP-006
      - COMP-007
      - COMP-008
      - COMP-010
      - COMP-011
      - COMP-013
      - COMP-015
      - COMP-016
      - COMP-017
      - COMP-018
      - COMP-019
      - COMP-020
      - COMP-021
    dependents:
      - COMP-009
    related: []
    
  history:
    created: 2026-02-06
    created_by: DEC-004
    last_modified: 2026-02-06
    modification_count: 4
    
  metadata:
    tags: [tooling, cli, contextos]
    owner: project
    notes: MVP CLI backed by Context Engine

- id: COMP-004
  name: Goal Tracker (Local Registry)
  type: structural/library
  status: active
  stability: alpha
  
  location:
    path: /src/goal-tracker/
    module: tooling
    
  purpose:
    description: File-backed goal registry with schema + hierarchy validation
    intent: Make goal hierarchy explicit and enforce INV-002 (goal alignment to primary)
    
  interfaces:
    provides:
      - Goal schema validation
      - GoalStore CRUD operations on goals_registry.md
    requires:
      - Node.js filesystem
      
  relationships:
    dependencies: []
    dependents:
      - COMP-003
      - COMP-012
    related: []
    
  history:
    created: 2026-02-06
    created_by: DEC-005
    last_modified: 2026-02-06
    modification_count: 1
    
  metadata:
    tags: [tooling, goals, validation]
    owner: project
    notes: Goal registry tooling for ContextOS MVP

- id: COMP-005
  name: Decision Recorder (Local Registry)
  type: structural/library
  status: active
  stability: alpha
  
  location:
    path: /src/decision-recorder/
    module: tooling
    
  purpose:
    description: File-backed decision history with schema validation and append-only recording
    intent: Preserve decision archaeology and prevent re-debate via structured decision capture
    
  interfaces:
    provides:
      - Decision schema validation
      - DecisionHistoryStore append + query operations on decision_history.md
    requires:
      - Node.js filesystem
      
  relationships:
    dependencies: []
    dependents:
      - COMP-003
      - COMP-012
    related: []
    
  history:
    created: 2026-02-06
    created_by: DEC-005
    last_modified: 2026-02-06
    modification_count: 1
    
  metadata:
    tags: [tooling, decisions, validation]
    owner: project
    notes: Decision history tooling for ContextOS MVP

- id: COMP-006
  name: Invariant Guardian (Local Checks)
  type: structural/library
  status: active
  stability: alpha
  
  location:
    path: /src/invariant-guardian/
    module: tooling
    
  purpose:
    description: Invariants registry parsing + automated local checks
    intent: Make invariants executable and CI-friendly (e.g., validate registries and detect index drift)
    
  interfaces:
    provides:
      - Invariant schema validation
      - InvariantStore query operations on invariants_registry.md
      - Automated check suite (`cad inv check`)
    requires:
      - Node.js filesystem
      
  relationships:
    dependencies: []
    dependents:
      - COMP-003
      - COMP-012
    related: []
    
  history:
    created: 2026-02-06
    created_by: DEC-006
    last_modified: 2026-02-06
    modification_count: 1
    
  metadata:
    tags: [tooling, invariants, checks]
    owner: project
    notes: Minimal invariant guardian for ContextOS MVP

- id: COMP-007
  name: Component Registry (Local Registry)
  type: structural/library
  status: active
  stability: alpha
  
  location:
    path: /src/component-registry/
    module: tooling
    
  purpose:
    description: File-backed component registry with schema and dependency consistency checks
    intent: Prevent duplicate components and enable dependency-aware changes through a queryable registry
    
  interfaces:
    provides:
      - Component schema validation
      - ComponentStore CRUD operations on component_registry.md
    requires:
      - Node.js filesystem
      
  relationships:
    dependencies: []
    dependents:
      - COMP-003
      - COMP-012
    related: []
    
  history:
    created: 2026-02-06
    created_by: DEC-007
    last_modified: 2026-02-06
    modification_count: 1
    
  metadata:
    tags: [tooling, components, registry, validation]
    owner: project
    notes: Component registry tooling for ContextOS MVP

- id: COMP-008
  name: Iteration Memory (Local Records)
  type: structural/library
  status: active
  stability: alpha
  
  location:
    path: /src/iteration-memory/
    module: tooling
    
  purpose:
    description: File-backed iteration record store with index generation
    intent: Preserve long-horizon continuity via explicit iteration start/end records linked to goals/decisions/context
    
  interfaces:
    provides:
      - Iteration schema validation
      - IterationStore CRUD operations on Iterations/
      - Index generation for Iterations/index.md
    requires:
      - Node.js filesystem
      
  relationships:
    dependencies: []
    dependents:
      - COMP-003
      - COMP-012
    related: []
    
  history:
    created: 2026-02-06
    created_by: DEC-008
    last_modified: 2026-02-06
    modification_count: 1
    
  metadata:
    tags: [tooling, iteration, memory, index]
    owner: project
    notes: Iteration memory tooling for ContextOS MVP

- id: COMP-009
  name: Context IDE (VS Code Extension)
  type: infrastructure/adapter
  status: in_development
  stability: alpha
  
  location:
    path: /context-ide/vscode/
    module: tooling
    
  purpose:
    description: VS Code extension scaffold that shells out to the cad CLI
    intent: Provide IDE UX for invariant checks and context retrieval workflows
    
  interfaces:
    provides:
      - "Commands: Run invariant check, search context units, show metrics, build context package, build package for active file, open Context/index.md"
      - "Status bar: show active goals"
    requires:
      - COMP-003
      
  relationships:
    dependencies:
      - COMP-003
    dependents: []
    related: []
    
  history:
    created: 2026-02-06
    created_by: DEC-010
    last_modified: 2026-02-06
    modification_count: 2
    
  metadata:
    tags: [ide, vscode, extension, tooling]
    owner: project
    notes: Minimal scaffold; uses local cad CLI in the workspace

- id: COMP-010
  name: Analytics (Local Metrics)
  type: infrastructure/utility
  status: active
  stability: alpha
  
  location:
    path: /src/analytics/
    module: tooling
    
  purpose:
    description: Compute local metrics over context and registries
    intent: Provide observability for ContextOS workflows via CLI and SDK
    
  interfaces:
    provides:
      - computeMetricsSummary (library)
      - "`cad metrics` command output"
    requires:
      - COMP-017
      
  relationships:
    dependencies:
      - COMP-017
    dependents:
      - COMP-003
      - COMP-012
    related: []
    
  history:
    created: 2026-02-06
    created_by: DEC-011
    last_modified: 2026-02-06
    modification_count: 1
    
  metadata:
    tags: [tooling, analytics, metrics, observability]
    owner: project
    notes: Local-only metrics to detect drift and overdue reviews

- id: COMP-011
  name: Bundle Sharing (CAD Bundle)
  type: infrastructure/utility
  status: active
  stability: alpha
  
  location:
    path: /src/bundle/
    module: tooling
    
  purpose:
    description: JSON bundle export/import for portable registry sharing
    intent: Enable multi-agent sharing without requiring a server
    
  interfaces:
    provides:
      - CadBundleSchema validation (zod)
      - "`cad bundle export/import` commands"
    requires: []
      
  relationships:
    dependencies: []
    dependents:
      - COMP-003
      - COMP-012
    related: []
    
  history:
    created: 2026-02-06
    created_by: DEC-011
    last_modified: 2026-02-06
    modification_count: 1
    
  metadata:
    tags: [tooling, sharing, bundle, import, export]
    owner: project
    notes: Portable bundles for handoff and offline sharing

- id: COMP-012
  name: CAD SDK (Agent Integration)
  type: structural/library
  status: active
  stability: alpha
  
  location:
    path: /src/cad-sdk/
    module: tooling
    
  purpose:
    description: Programmatic API for ContextOS workflows (no CLI shell-out required)
    intent: Enable agent frameworks to integrate ContextOS via direct function calls
    
  interfaces:
    provides:
      - ContextProvider (context package builder)
      - Re-exports of core stores + helpers
    requires:
      - COMP-002
      - COMP-004
      - COMP-005
      - COMP-006
      - COMP-007
      - COMP-008
      - COMP-010
      - COMP-011
      - COMP-015
      - COMP-016
      - COMP-017
      
  relationships:
    dependencies:
      - COMP-002
      - COMP-004
      - COMP-005
      - COMP-006
      - COMP-007
      - COMP-008
      - COMP-010
      - COMP-011
      - COMP-015
      - COMP-016
      - COMP-017
    dependents:
      - COMP-020
    related: []
    
  history:
    created: 2026-02-06
    created_by: DEC-011
    last_modified: 2026-02-06
    modification_count: 1
    
  metadata:
    tags: [tooling, sdk, agent, integration]
    owner: project
    notes: Minimal SDK focused on context package retrieval and store access

- id: COMP-013
  name: Architecture Invariant Checker
  type: behavioral/validator
  status: active
  stability: alpha

  location:
    path: /src/architecture/
    module: tooling

  purpose:
    description: Static module-boundary checks for core store layering and coupling constraints
    intent: Enforce architectural separation so core stores remain cohesive and loosely coupled

  interfaces:
    provides:
      - checkCoreModuleBoundaries (architectural invariant validation)
    requires: []

  relationships:
    dependencies: []
    dependents:
      - COMP-003
    related:
      - COMP-006

  history:
    created: 2026-02-07
    created_by: DEC-012
    last_modified: 2026-02-07
    modification_count: 1

  metadata:
    tags: [architecture, invariants, layering, validation]
    owner: project
    notes: Used by `cad check` to enforce core module boundaries.

- id: COMP-014
  name: Runtime Store Cache
  type: infrastructure/cache
  status: active
  stability: alpha
  location:
    path: /src/runtime/
    module: runtime
  purpose:
    description: Cross-process cache layer for store snapshots plus retrieval, semsearch, graph, and acceptance-model artifacts.
    intent: Reduce repeated parsing/compute cost for local checks, retrieval, cognition graph operations, and adaptive-v2 feedback modeling.
  interfaces:
    provides:
      - loadStoreSnapshot cache API
      - fingerprint-based cache invalidation by path, size, and mtime
      - retrieval corpus + semsearch embedding caches
      - cognition graph cache + acceptance model cache
    requires: []
  relationships:
    dependencies: []
    dependents:
      - COMP-015
      - COMP-017
    related:
      - COMP-003
      - COMP-006
      - COMP-002
  history:
    created: 2026-02-09
    created_by: DEC-013
    last_modified: 2026-02-09
    modification_count: 1
  metadata:
    tags: [runtime, cache, performance]
    owner: project
    notes: Added for deterministic cache-backed local read optimization.

- id: COMP-015
  name: Cognition Kernel
  type: structural/library
  status: active
  stability: alpha

  location:
    path: /src/cognition/
    module: tooling

  purpose:
    description: Builds typed cognition graph state and Bayesian acceptance priors from deterministic local artifacts.
    intent: Make cognition-layer reasoning explicit, measurable, and reproducible in local-first workflows.

  interfaces:
    provides:
      - typed cognition graph builder + metrics
      - acceptance model fit + scoring utilities
      - cognition state assembly from store snapshots
    requires:
      - COMP-014

  relationships:
    dependencies:
      - COMP-014
    dependents:
      - COMP-003
      - COMP-012
      - COMP-016
    related:
      - COMP-002
      - COMP-010

  history:
    created: 2026-02-13
    created_by: DEC-016
    last_modified: 2026-02-13
    modification_count: 1

  metadata:
    tags: [cognition, graph, acceptance, feedback]
    owner: project
    notes: Encapsulates cognition graph and acceptance-prior modeling primitives.

- id: COMP-016
  name: Deterministic Planning
  type: behavioral/orchestrator
  status: active
  stability: alpha

  location:
    path: /src/planning/
    module: tooling

  purpose:
    description: Deterministic HTN-style planning for task execution protocols.
    intent: Produce reproducible, reviewable work plans anchored to goals, invariants, and graph signals.

  interfaces:
    provides:
      - planTask planner
      - task-plan markdown renderer
      - planning summary metadata for task sessions
    requires:
      - COMP-015

  relationships:
    dependencies:
      - COMP-015
    dependents:
      - COMP-003
      - COMP-012
      - COMP-017
    related:
      - COMP-008
      - COMP-010

  history:
    created: 2026-02-13
    created_by: DEC-016
    last_modified: 2026-02-13
    modification_count: 1

  metadata:
    tags: [planning, htn, protocol, determinism]
    owner: project
    notes: Deterministic planner for operational task protocols.

- id: COMP-017
  name: Task Sessions & Productivity Runtime
  type: infrastructure/utility
  status: active
  stability: alpha

  location:
    path: /src/runtime/taskSession.ts
    module: runtime

  purpose:
    description: Persistent task session state and productivity telemetry for protocol compliance and adoption analytics.
    intent: Connect planned work, executed checkpoints, and feedback loops to measurable runtime evidence.

  interfaces:
    provides:
      - task session lifecycle store
      - protocol event logging
      - productivity event logging
    requires:
      - COMP-014
      - COMP-016

  relationships:
    dependencies:
      - COMP-014
      - COMP-016
    dependents:
      - COMP-003
      - COMP-010
      - COMP-012
    related:
      - COMP-008

  history:
    created: 2026-02-13
    created_by: DEC-016
    last_modified: 2026-02-13
    modification_count: 1

  metadata:
    tags: [task-session, productivity, protocol, runtime]
    owner: project
    notes: Session/protocol runtime substrate used by CLI commands and analytics.

- id: COMP-018
  name: ContextOS Cloud Client (Sync + Metrics)
  type: infrastructure/adapter
  status: active
  stability: alpha

  location:
    path: /src/cloud/cloudClient.ts
    module: tooling

  purpose:
    description: Minimal HTTP client for the ContextOS Cloud API (bundles + metrics).
    intent: Enable paid Cloud sync/backup and dashboards while keeping the canonical store local-first.

  interfaces:
    provides:
      - CloudClient (Cloud API HTTP client)
    requires: []

  relationships:
    dependencies: []
    dependents:
      - COMP-003
      - COMP-019
    related:
      - COMP-012

  history:
    created: 2026-02-15
    created_by: DEC-XXX
    last_modified: 2026-02-15
    modification_count: 1

  metadata:
    tags: [cloud, sync, bundle, metrics, monetization]
    owner: project
    notes: MVP cloud adapter; server implementation lives under cloud/ (separate deployable).

- id: COMP-019
  name: Local Stack Orchestrator (Supabase + Cloud Web)
  type: infrastructure/utility
  status: active
  stability: alpha

  location:
    path: /src/local/
    module: tooling

  purpose:
    description: One-command local bootstrap for Supabase + Cloud Web dev stack, with process management and health checks.
    intent: Enable zero-manual-fix local execution of Cloud features for non-technical and technical users.

  interfaces:
    provides:
      - cad local up|down|status command surface
      - supabase start/stop/status wrappers
      - internal job worker loop bootstrap
      - local cloud project linking
    requires:
      - COMP-018

  relationships:
    dependencies:
      - COMP-018
    dependents:
      - COMP-003
    related:
      - COMP-012

  history:
    created: 2026-02-18
    created_by: DEC-XXX
    last_modified: 2026-02-18
    modification_count: 1

  metadata:
    tags: [local, bootstrap, supabase, cloud, worker, devx]
    owner: project
    notes: Local-first dev orchestration; uses .cad/local state and logs.

- id: COMP-020
  name: Local Autonomous Agent Runtime (Evidence + Repair Loop)
  type: structural/library
  status: active
  stability: alpha

  location:
    path: /src/agent/
    module: agent

  purpose:
    description: Local autonomous agent runner with bounded tool execution, policy guards, validation gates, and evidence artifacts.
    intent: Turn requirements into auditable code changes that are verified by deterministic checks and test evidence.

  interfaces:
    provides:
      - cad agent local run|get|list|cancel
      - run artifacts under .cad/runs/<runId>/
      - policy enforcement (protected paths, allowlisted commands)
      - validation + bounded repair cycles
    requires:
      - COMP-012

  relationships:
    dependencies:
      - COMP-012
    dependents:
      - COMP-003
    related:
      - COMP-014
      - COMP-016

  history:
    created: 2026-02-18
    created_by: DEC-XXX
    last_modified: 2026-02-18
    modification_count: 1

  metadata:
    tags: [agent, autonomy, evidence, validation, safety]
    owner: project
    notes: Provider-agnostic BYOK LLM adapter with deterministic artifact capture.

- id: COMP-021
  name: Local Plugin Runtime (Permission Sandbox)
  type: infrastructure/adapter
  status: active
  stability: alpha

  location:
    path: /src/plugins/
    module: plugins

  purpose:
    description: Local plugin execution host with explicit permissions and structured JSON I/O.
    intent: Enable extensibility while constraining filesystem/process access and capturing execution evidence.

  interfaces:
    provides:
      - cad plugins run local execution
      - Node permission sandbox wrapper for fs/process controls
      - structured stdout JSON protocol (ok/output/error)
    requires: []

  relationships:
    dependencies: []
    dependents:
      - COMP-003
    related:
      - COMP-020

  history:
    created: 2026-02-18
    created_by: DEC-XXX
    last_modified: 2026-02-18
    modification_count: 1

  metadata:
    tags: [plugins, sandbox, permissions, extensibility]
    owner: project
    notes: Local-only runtime; cloud artifact distribution and scans are separate components.

- id: COMP-022
  name: Local Runner Daemon (Cloud Agent Runs)
  type: infrastructure/service
  status: active
  stability: alpha

  location:
    path: /src/runner/
    module: tooling

  purpose:
    description: Local runner daemon that claims Cloud run assignments, executes the autonomous agent in isolated workspaces, and reports artifacts back to Cloud.
    intent: Enable real agent execution for SaaS without granting Cloud direct write access to user repos (local-first default).

  interfaces:
    provides:
      - cad runner init|start|status
      - runner assignment claim/heartbeat/report loop
      - worktree-based execution and optional patch apply-back
    requires: []

  relationships:
    dependencies: []
    dependents: []
    related:
      - COMP-019
      - COMP-020

  history:
    created: 2026-02-18
    created_by: DEC-XXX
    last_modified: 2026-02-18
    modification_count: 1

  metadata:
    tags: [runner, cloud, agent, daemon, worktree, evidence]
    owner: project
    notes: Local-first execution bridge for Cloud control plane; reports diffs/evidence and supports self-hosted deployment patterns.
```
<!-- CAD:END components-active -->

### Proposed Components

> Tooling note: `cad` prefers the `components-proposed` CAD markers around the YAML list and falls back to this heading.  
> Keep both marker comments and a stable heading for compatibility with older tooling.

<!-- CAD:BEGIN components-proposed -->
```yaml
# Components that are planned but not yet built
# Add entries here when planning new components
```
<!-- CAD:END components-proposed -->

### Deprecated Components

> Tooling note: `cad` prefers the `components-deprecated` CAD markers around the YAML list and falls back to this heading.  
> Keep both marker comments and a stable heading for compatibility with older tooling.

<!-- CAD:BEGIN components-deprecated -->
```yaml
# Components scheduled for removal
# Include migration path and removal date
```
<!-- CAD:END components-deprecated -->

---

## Learning Notes (Added)

### Safe editing rules

This registry contains multiple machine-parsed sections. Tooling prefers CAD markers:

- `components-active`
- `components-proposed`
- `components-deprecated`

Practical implications:
- keep marker comments stable,
- keep the corresponding anchor headings stable (fallback),
- and avoid inserting additional `yaml` fences inside the marker blocks above the real lists.

### Recommended workflow (CLI + validation)

```powershell
node dist/cli.js comp add --from docs/examples/component.yml
node dist/cli.js comp validate
node dist/cli.js comp audit --json
node dist/cli.js check
```

### Real-world payoff: dependency discipline

The component registry is not only a catalog; it is an enforceable architecture map.
If you add a new module/subsystem, registering it early prevents a common failure mode:

> “The code exists, but no one knows it exists, so it gets rebuilt.”

If you want a quick “architecture picture”, generate the dependency graph:

```powershell
node dist/cli.js comp graph --format mermaid --out docs/component-graph.mmd
```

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
