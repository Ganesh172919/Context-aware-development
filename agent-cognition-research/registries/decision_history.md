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

> Tooling note: `cad` prefers the `decisions-current` CAD markers around the YAML list and falls back to this heading.  
> Keep both marker comments and a stable heading for compatibility with older tooling.

### Foundational Decisions

<!-- CAD:BEGIN decisions-current -->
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

- id: DEC-004
  title: Build MVP Context Store + CLI (cad)
  type: architectural
  status: decided
  
  decision:
    statement: "Implement a local, file-backed Context Store with strict schema validation and a CLI (cad) for Context/ CRUD + indexing"
    rationale: "Context units must be easy to create, validate, and retrieve; manual-only workflows are too error-prone for long-horizon agent work"
    
  context:
    situation: "The repository has a Context/ store and templates, but no enforcement or tooling to prevent invalid/missing context"
    constraints:
      - Must remain Markdown-file based and git-friendly
      - Must follow the context unit template fields strictly
      - Must support incremental adoption (start with Context/)
      - Must be testable and runnable locally
    goals_active:
      - GOAL-001
      - GOAL-002
    system_state: "Research corpus present; Context/ seeded; no CLI/runtime"
    
  alternatives:
    - option: "Manual editing only"
      pros: [Zero code, immediate]
      cons: [Inconsistent formatting, validation errors, index drift]
      rejection_reason: "Does not scale and increases context noise/fragility"
      
    - option: "Database-backed context system"
      pros: [Queryable, structured]
      cons: [Operational overhead, less transparent, premature complexity]
      rejection_reason: "Overkill for MVP; git-native workflow preferred first"
      
    - option: "Adopt a generic memory store (e.g., conversation memory)"
      pros: [Fast start, existing tools]
      cons: [Not aligned with templates/protocols, weaker decision traceability]
      rejection_reason: "Needs to be decision-shaping and repository-native"
      
  consequences:
    expected:
      - Context units become reliably parseable and validated
      - Context index stays consistent and regeneratable
      - Faster, safer agent actions due to reduced ambiguity
      - Foundation for goal/decision/invariant tooling layers
    actual: []
    
  relationships:
    components_affected: [Context, COMP-002, COMP-003]
    supersedes: null
    superseded_by: null
    related_decisions: [DEC-001, DEC-002, DEC-003]
    
  timeline:
    proposed: 2026-02-06
    decided: 2026-02-06
    implemented: 2026-02-06
    reviewed: null
    
  metadata:
    decision_maker: project_agent
    confidence: high
    reversibility: moderate
    tags: [tooling, context, cli, mvp]

- id: DEC-005
  title: Add Goal Tracker + Decision Recorder to CAD CLI
  type: architectural
  status: decided
  
  decision:
    statement: "Extend cad with schema-validated goal and decision registry tooling (`cad goal`, `cad decision`)"
    rationale: "Goals and decisions must be easy to record and validate; manual-only edits increase drift and formatting errors"
    
  context:
    situation: "Context Store tooling exists; goals and decisions need first-class registry management"
    constraints:
      - Must preserve existing registry Markdown structure (YAML code blocks)
      - Must be git-friendly and local-first
      - Must validate schema and goal hierarchy invariants
    goals_active:
      - GOAL-001
    system_state: "goals_registry.md and decision_history.md exist but require manual edits"
    
  alternatives:
    - option: "Manual edits only"
      pros: [No additional tooling]
      cons: [High drift risk, hard to validate, inconsistent formatting]
      rejection_reason: "Increases error rate and undermines retrieval reliability"
      
    - option: "Separate database-backed registries"
      pros: [Queryable, structured]
      cons: [Operational overhead, less transparent]
      rejection_reason: "Premature for MVP; keep Markdown + git"
      
  consequences:
    expected:
      - Goals become queryable and hierarchy-validated (INV-002)
      - Decisions can be appended and validated without reformatting history
      - Reduced drift and re-litigation during long-horizon work
    actual: []
    
  relationships:
    components_affected: [COMP-003, COMP-004, COMP-005]
    supersedes: null
    superseded_by: null
    related_decisions: [DEC-001, DEC-004]
    
  timeline:
    proposed: 2026-02-06
    decided: 2026-02-06
    implemented: 2026-02-06
    reviewed: null
    
  metadata:
    decision_maker: project_agent
    confidence: high
    reversibility: easy
    tags: [tooling, goals, decisions, cli]

- id: DEC-006
  title: Add Invariant Guardian Checks (cad inv)
  type: architectural
  status: decided
  
  decision:
    statement: "Implement an Invariant Guardian that parses invariants_registry.md and provides `cad inv check` for automated local health checks"
    rationale: "Invariants must be executable guardrails; automated checks reduce regressions and catch index/registry drift early"
    
  context:
    situation: "Context/goals/decisions registries are now tool-managed; invariants need an execution path"
    constraints:
      - Must remain local-first and git-friendly
      - Must validate existing registries without requiring reformatting them
      - Must return non-zero on failure for CI/pre-commit usage
    goals_active:
      - GOAL-001
    system_state: "cad CLI validates Context/, goals, and decision history"
    
  alternatives:
    - option: "Manual invariant checks only"
      pros: [No additional tooling]
      cons: [Easy to forget, not CI-friendly]
      rejection_reason: "Misses regressions and increases drift risk"
      
    - option: "Full CI integration first"
      pros: [Immediate enforcement]
      cons: [Harder to iterate locally]
      rejection_reason: "Start with local checks, then add CI hooks"
      
  consequences:
    expected:
      - Invariants registry becomes machine-parseable and queryable
      - Automated checks catch invalid registries and Context/index.md drift
      - Foundation for CI/pre-commit enforcement
    actual: []
    
  relationships:
    components_affected: [COMP-003, COMP-006]
    supersedes: null
    superseded_by: null
    related_decisions: [DEC-001, DEC-004, DEC-005]
    
  timeline:
    proposed: 2026-02-06
    decided: 2026-02-06
    implemented: 2026-02-06
    reviewed: null
    
  metadata:
    decision_maker: project_agent
    confidence: high
    reversibility: easy
    tags: [tooling, invariants, checks, cli]

- id: DEC-007
  title: Add Component Registry Tooling (cad comp)
  type: architectural
  status: decided
  
  decision:
    statement: "Implement a file-backed component registry store and `cad comp` CLI for list/get/search/add/update/validate"
    rationale: "Agents must consult a single authoritative component list before building; tooling reduces duplication and enables dependency-aware changes"
    
  context:
    situation: "Component registry exists as a document but lacks validation and workflows"
    constraints:
      - Must preserve existing Markdown registry format (YAML code blocks)
      - Must support dependency consistency checks (dependencies ↔ dependents)
      - Must integrate into invariant checks for fast feedback
    goals_active:
      - GOAL-001
      - GOAL-005
    system_state: "cad manages context/goals/decisions/invariants; components still manual"
    
  alternatives:
    - option: "Manual component registration only"
      pros: [No tooling]
      cons: [Easy to drift, hard to validate dependencies]
      rejection_reason: "Fails INV-003/blank-slate prevention in practice"
      
    - option: "Auto-discover components from code only"
      pros: [Less manual work]
      cons: [Loses intent fields; hard to capture rationale]
      rejection_reason: "Registry must include purpose/intent, not just code locations"
      
  consequences:
    expected:
      - Components become queryable and validated
      - Dependency inconsistencies detected early
      - Reduced duplicate component creation
    actual: []
    
  relationships:
    components_affected: [COMP-003, COMP-007]
    supersedes: null
    superseded_by: null
    related_decisions: [DEC-001, DEC-004, DEC-006]
    
  timeline:
    proposed: 2026-02-06
    decided: 2026-02-06
    implemented: 2026-02-06
    reviewed: null
    
  metadata:
    decision_maker: project_agent
    confidence: high
    reversibility: easy
    tags: [tooling, components, registry, cli]

- id: DEC-008
  title: Add Iteration Memory Tooling (cad iter)
  type: architectural
  status: decided
  
  decision:
    statement: "Implement Iteration Memory records in Iterations/ with `cad iter` commands and an index"
    rationale: "Iteration records preserve continuity across sessions and prevent rework by making objectives, outcomes, and links explicit"
    
  context:
    situation: "Context/goals/decisions/invariants/components are tool-managed; iteration continuity needs first-class records"
    constraints:
      - Must be Markdown + YAML and git-friendly
      - Must support an iteration index for quick navigation
      - Must capture start/end state cheaply (git snapshots when available)
    goals_active:
      - GOAL-001
      - GOAL-006
    system_state: "CLI exists for registries; no iteration record store"
    
  alternatives:
    - option: "Use git history only"
      pros: [Already available]
      cons: [No objective/outcome fields, hard to link to goals/context]
      rejection_reason: "Insufficient for iteration continuity and archaeology"
      
    - option: "Single monolithic iteration log"
      pros: [Simple file]
      cons: [Hard to index and query, becomes bloated]
      rejection_reason: "Prefer one-file-per-iteration + index"
      
  consequences:
    expected:
      - Iterations become queryable and linkable
      - Reduced rework and better handoffs via explicit objectives/outcomes
      - Foundation for session init/end protocols and analytics
    actual: []
    
  relationships:
    components_affected: [Iterations, COMP-003, COMP-008]
    supersedes: null
    superseded_by: null
    related_decisions: [DEC-001, DEC-004, DEC-006]
    
  timeline:
    proposed: 2026-02-06
    decided: 2026-02-06
    implemented: 2026-02-06
    reviewed: null
    
  metadata:
    decision_maker: project_agent
    confidence: high
    reversibility: easy
    tags: [tooling, iteration, memory, cli]

- id: DEC-009
  title: Add Context Package Retrieval (cad ctx package)
  type: design
  status: decided
  
  decision:
    statement: "Add `cad ctx package` to assemble a minimal, budgeted set of context units for a task, anchored by goals/components"
    rationale: "Agents need protocol-aware pre-action loading without overload; packaging reduces manual search and enforces a context budget"
    
  context:
    situation: "Context units exist and are searchable, but there is no single command that returns a minimal context package for a task/goal"
    constraints:
      - Must remain git-friendly (Markdown + YAML)
      - Must work without embeddings/remote services in MVP
      - Must support a simple character budget to prevent overload
      - Must prefer goal-linked context when available
    goals_active:
      - GOAL-001
    system_state: "cad supports ctx list/get/search/validate/index; retrieval requires manual assembly"
    
  alternatives:
    - option: "Manual `cad ctx search` + `cad ctx get`"
      pros: [No new code, flexible]
      cons: [Slow, easy to miss core context, no budget enforcement]
      rejection_reason: "Too much friction for pre-action protocols; encourages ad-hoc retrieval"
      
    - option: "Semantic retrieval with embeddings"
      pros: [Better recall, natural language queries]
      cons: [Adds ML dependencies/storage, higher complexity for MVP]
      rejection_reason: "Out of scope for MVP; start with deterministic heuristic retrieval"
      
    - option: "LLM-only retrieval prompt"
      pros: [Potentially higher quality selection]
      cons: [Requires LLM calls, non-deterministic, harder to test]
      rejection_reason: "Need local, testable retrieval first; prompts remain available as guidance"
      
  consequences:
    expected:
      - "Single command produces a minimal context unit set for a task"
      - "Budget limits reduce context overload risk"
      - "Outputs are deterministic and testable"
    actual: []
    
  relationships:
    components_affected: [COMP-002, COMP-003]
    supersedes: null
    superseded_by: null
    related_decisions: [DEC-004, DEC-006]
    
  timeline:
    proposed: 2026-02-06
    decided: 2026-02-06
    implemented: 2026-02-06
    reviewed: null
    
  metadata:
    decision_maker: project_agent
    confidence: high
    reversibility: easy
    tags: [tooling, context, retrieval, package, cli]

- id: DEC-010
  title: Add VS Code Extension Scaffold (context-ide)
  type: design
  status: decided
  
  decision:
    statement: "Create a minimal VS Code extension scaffold that shells out to `cad` for invariant checks and context retrieval"
    rationale: "IDE integration should reuse the CLI as the single source of truth, avoiding duplicated parsing/validation logic while enabling faster workflows"
    
  context:
    situation: "cad exists as a CLI, but there is no IDE surface for running checks or retrieving context packages"
    constraints:
      - Must remain local-first for MVP (no cloud services)
      - Must reuse cad CLI rather than re-implement stores in the extension
      - Must work with a workspace that contains Context/ and registries
    goals_active:
      - GOAL-001
    system_state: "Validated registries exist; workflows require terminal usage"
    
  alternatives:
    - option: "Parse registries directly inside the extension"
      pros: [No external process, potentially faster UI]
      cons: [Duplicates logic, risk of drift from cad behavior, more maintenance]
      rejection_reason: "Keep cad as the authoritative implementation; extension remains a thin UX layer"
      
    - option: "Build a web dashboard first"
      pros: [Rich UI, sharable]
      cons: [More infrastructure, slower iteration, out of scope for MVP]
      rejection_reason: "Start with IDE scaffold; dashboard can follow after adoption"
      
    - option: "Use editor tasks only (no extension code)"
      pros: [Very small footprint]
      cons: [No discoverable commands, weak UX, no structured output handling]
      rejection_reason: "Need a minimal command surface + output integration for usability"
      
  consequences:
    expected:
      - "Invariant checks runnable from VS Code command palette"
      - "Context search and package commands available in-editor"
      - "Foundation for a future context panel and richer IDE integrations"
    actual: []
    
  relationships:
    components_affected: [COMP-003, COMP-009]
    supersedes: null
    superseded_by: null
    related_decisions: [DEC-004, DEC-009]
    
  timeline:
    proposed: 2026-02-06
    decided: 2026-02-06
    implemented: 2026-02-06
    reviewed: null
    
  metadata:
    decision_maker: project_agent
    confidence: medium
    reversibility: easy
    tags: [tooling, ide, vscode, extension]

- id: DEC-011
  title: Implement analytics, semantic search, bundle sharing, and cad-sdk (local-first)
  type: architectural
  status: decided
  decision:
    statement: |
      Extend the ContextOS MVP with local analytics (`cad metrics`), semantic-ish
      vector search over context units (`cad ctx semsearch`), a portable bundle
      export/import mechanism (`cad bundle`), and a minimal programmatic SDK
      (`src/cad-sdk/`), while keeping the system local-first and git-friendly.
    rationale: |
      These additions complete the remaining core roadmap items without adding
      external infrastructure. They improve discoverability (IDE + CLI), retrieval
      quality (vector similarity), operability (metrics), portability (bundle),
      and integration into agent frameworks (SDK).
  context:
    situation: |
      The MVP CLI and registries exist, and a VS Code extension scaffold is in
      place. Remaining roadmap items included analytics/observability, semantic
      search/embeddings, multi-agent sharing, and an agent SDK.
    constraints:
      - Must be local-first and work without network access
      - Must remain Markdown/YAML + git friendly for human review
      - Must avoid duplicating logic across tools (CLI remains source of truth)
      - Must keep schema validation strict and testable
    goals_active:
      - GOAL-001
    system_state: |
      `cad` supports registry CRUD/validation and budgeted `ctx package`; IDE
      integration exists as a thin CLI wrapper. No metrics, semantic search, or
      portable sharing mechanism existed yet.
  alternatives:
    - option: Defer analytics/search/sharing until cloud tier
      pros:
        - Less MVP surface area
      cons:
        - Slower iteration and weaker local workflows
      rejection_reason: These are local workflows and should exist in the open-source MVP.
    - option: Use hosted embeddings by default
      pros:
        - Potentially higher semantic quality
      cons:
        - Requires API keys and network access; reduces reproducibility
      rejection_reason: Local-first default is required; remote providers can be optional later.
  consequences:
    expected:
      - Developers can quickly assess repo health via `cad metrics`.
      - Agents can find relevant context via vector similarity (`cad ctx semsearch`).
      - Teams can exchange portable context bundles (`cad bundle export/import`).
      - Agent frameworks can integrate via `src/cad-sdk/` without shelling out.
    actual: []
  relationships:
    components_affected:
      - COMP-002
      - COMP-003
      - COMP-009
      - COMP-010
      - COMP-011
      - COMP-012
    supersedes: null
    superseded_by: null
    related_decisions:
      - DEC-009
      - DEC-010
  timeline:
    proposed: 2026-02-06
    decided: 2026-02-06
    implemented: 2026-02-06
    reviewed: null
  metadata:
    decision_maker: project_agent
    confidence: high
    reversibility: moderate
    tags:
      - tooling
      - analytics
      - embeddings
      - sharing
      - sdk
      - ide

- id: DEC-013
  title: Add retrieval profiles, deterministic evaluation/tuning, and perf bench gate
  type: design
  status: decided
  decision:
    statement: |
      Extend ContextOS retrieval with profile-aware package/semsearch/eval flows,
      add deterministic retrieval tuning (`cad ctx tune`), and add local warm-read
      performance benchmarking (`cad perf bench`) with optional p95 assertions.
    rationale: |
      Retrieval quality and runtime performance need deterministic, local-first
      measurement and repeatable tuning workflows without changing default behavior.
  context:
    situation: |
      Retrieval commands existed, but profile selection, repeatable suite-driven
      tuning, and explicit local performance gates were not unified into a single
      reproducible workflow.
    constraints:
      - Keep behavior additive and non-breaking by default
      - Preserve deterministic local execution (no network dependency)
      - Provide machine-readable artifacts for CI and local regression checks
    goals_active:
      - GOAL-001
    system_state: |
      `cad ctx package` and `cad ctx semsearch` were available, and retrieval eval
      artifacts existed, but profile-aware workflows and perf gating needed release
      hardening for 0.3.0.
  alternatives:
    - option: Keep ad-hoc manual tuning and benchmark runs
      pros:
        - Minimal implementation changes
      cons:
        - Hard to reproduce and compare outcomes
      rejection_reason: Manual workflows do not support reliable quality gates.
    - option: Use non-deterministic remote evaluation/tuning
      pros:
        - Potentially richer scoring signals
      cons:
        - External dependencies and unstable outputs
      rejection_reason: Conflicts with local-first deterministic release goals.
  consequences:
    expected:
      - Retrieval profile usage is explicit and repeatable across CLI/IDE workflows
      - Tuning winner selection is deterministic and testable
      - Local p95 performance gating can catch regressions before release
      - Evaluation and regression artifacts remain reproducible
    actual: []
  relationships:
    components_affected:
      - COMP-002
      - COMP-003
      - COMP-009
      - COMP-010
      - COMP-012
      - COMP-014
    supersedes: null
    superseded_by: null
    related_decisions:
      - DEC-009
      - DEC-010
      - DEC-011
  timeline:
    proposed: 2026-02-09
    decided: 2026-02-09
    implemented: 2026-02-09
    reviewed: null
  metadata:
    decision_maker: project_agent
    confidence: high
    reversibility: moderate
    tags:
      - retrieval
      - profiles
      - evaluation
      - tuning
      - performance
      - local-first

- id: DEC-014
  title: Add git-aware incremental refresh for runtime store snapshots
  type: design
  status: decided
  decision:
    statement: |
      When possible, fingerprint store roots using git-tree keys (clean repo) and
      perform git-aware incremental refresh of cached store snapshots across:
      - clean git-tree -> dirty working tree transitions, and
      - clean head -> head changes after pull/merge.
    rationale: |
      The common dev loop ("edit one file, then run cad") should not require a full
      store re-parse. Git already has the minimal changed-path set; using it keeps
      snapshot refresh scale-safe without adding new dependencies.
  context:
    situation: |
      The existing store snapshot cache was fast on warm hits, but transitions from
      git-clean to dirty (or a new HEAD) could force full refresh and re-parse many files.
    constraints:
      - Local-first and deterministic by default
      - Best-effort git usage (must still work when git is unavailable)
      - Correctness first (fallback to full refresh on any uncertainty)
    goals_active:
      - GOAL-001
    system_state: |
      Runtime store snapshots existed under `.cad/cache/`, and incremental refresh
      existed primarily for stat fingerprints. Git-aware deltas were not applied.
  alternatives:
    - option: Always use stat fingerprints
      pros:
        - No git dependency and works everywhere
      cons:
        - More expensive invalidation and refresh as store size grows
      rejection_reason: Stat-only misses a high-signal change oracle already present in git.
    - option: Always full refresh on mismatch
      pros:
        - Simple implementation
      cons:
        - Scales poorly on common "first change" workflow
      rejection_reason: Unacceptable for 10k-unit scale targets.
  consequences:
    expected:
      - Dirty transitions re-parse only changed store files in the common case
      - Head changes on clean repos refresh only changed store files
      - Full refresh remains the safe fallback when git signals are missing/ambiguous
    actual: []
  relationships:
    components_affected:
      - COMP-014
      - COMP-003
    supersedes: null
    superseded_by: null
    related_decisions:
      - DEC-013
  timeline:
    proposed: 2026-02-12
    decided: 2026-02-12
    implemented: 2026-02-12
    reviewed: null
  metadata:
    decision_maker: project_agent
    confidence: medium
    reversibility: moderate
    tags:
      - runtime
      - cache
      - performance
      - git

- id: DEC-015
  title: Introduce cache policy (read-only) for derived artifacts
  type: design
  status: decided
  decision:
    statement: |
      Add a cache policy (`read-write`|`read-only`) for derived artifacts under `.cad/cache/**`,
      with `read-write` as the default. In `read-only` mode, ContextOS must not write cache
      artifacts and should fall back to in-memory computation when feasible.
    rationale: |
      Some environments require reproducible "no writes" operation (CI sandboxes, hermetic runs,
      and conservative workflows). A first-class policy is clearer and safer than ad-hoc `--no-cache`
      flags scattered across commands.
  context:
    situation: |
      Cache-backed workflows improved performance, but there was no uniform guarantee that derived
      caches would not be written when running in read-only contexts.
    constraints:
      - Preserve default behavior for existing users (read-write)
      - Keep the system usable in read-only mode via in-memory fallbacks
      - Enforce "no writes" as a strong invariant when requested
    goals_active:
      - GOAL-001
    system_state: |
      `.cad/cache/**` contained store snapshots and retrieval/search caches. Commands used a mix of
      cache hit/miss behavior, with no unified "refuse writes" switch.
  alternatives:
    - option: Use only `--no-cache`
      pros:
        - Minimal surface area
      cons:
        - Does not guarantee no writes; some commands still need caches for correctness/perf
      rejection_reason: Policy must explicitly govern disk writes, not just cache reads.
    - option: Delete caches after each run
      pros:
        - Avoids persistence
      cons:
        - Still performs writes/deletes; slower and not hermetic
      rejection_reason: Conflicts with true read-only requirements.
  consequences:
    expected:
      - Users can run `cad` and the SDK without writing `.cad/cache/**` when required
      - Cache warm/clear/gc operations fail fast in read-only mode
      - Read workflows remain functional via in-memory recomputation
    actual: []
  relationships:
    components_affected:
      - COMP-014
      - COMP-003
      - COMP-012
    supersedes: null
    superseded_by: null
    related_decisions:
      - DEC-014
  timeline:
    proposed: 2026-02-12
    decided: 2026-02-12
    implemented: 2026-02-12
    reviewed: null
  metadata:
    decision_maker: project_agent
    confidence: high
    reversibility: moderate
    tags:
      - runtime
      - cache
      - policy
      - reproducibility

- id: DEC-016
  title: Promote cognition-layer research artifacts and adaptive-v2 eval controls
  type: design
  status: decided
  decision:
    statement: |
      Treat cognition graph outputs, feedback calibration, adaptive-v2 ablations, and deterministic
      task plans as first-class evidence artifacts. Extend `cad ctx eval` with fixture-driven
      adaptive-v2 controls (`--feedback-file`, `--feedback-min-events`, `--acceptance-weight`)
      and record requested/effective strategy metadata for deterministic research runs.
    rationale: |
      Cognition-layer capabilities existed but were not fully observable or reproducible in the
      shared eval harness. Making artifacts and fallback behavior explicit closes the loop between
      theory, implementation, and CI governance.
  context:
    situation: |
      The repository added typed cognition graphs, Bayesian acceptance priors, and deterministic
      planning, but evidence flows and eval harnesses lagged behind these capabilities.
    constraints:
      - Preserve local-first deterministic behavior (no remote dependencies)
      - Keep report/schema changes additive for compatibility
      - Ensure adaptive-v2 gracefully falls back when feedback is insufficient
    goals_active:
      - GOAL-001
    system_state: |
      Existing evidence refresh already emitted core retrieval/perf artifacts; cognition-layer
      artifacts and adaptive-v2 eval metadata needed stronger integration and gating.
  alternatives:
    - option: Keep adaptive-v2 evaluation only in `ctx package`
      pros:
        - Smaller CLI surface
      cons:
        - Retrieval suites cannot evaluate adaptive-v2 deterministically
      rejection_reason: Research comparisons require suite-level evaluation parity.
    - option: Add non-deterministic online feedback/model services
      pros:
        - Potentially richer model behavior
      cons:
        - Breaks local-first determinism and reproducibility guarantees
      rejection_reason: Conflicts with foundational ContextOS invariants.
  consequences:
    expected:
      - Evidence refresh and dashboards expose cognition/connectivity and calibration signals
      - Adaptive-v2 can be evaluated reproducibly in `cad ctx eval`
      - Suggestion graph connectivity becomes measurable via `SUG_DRAFT_RELATED` edges
      - Scale/perf gates include cognition operations and acceptance-model costs
    actual: []
  relationships:
    components_affected:
      - COMP-003
      - COMP-014
      - COMP-015
      - COMP-016
      - COMP-017
    supersedes: null
    superseded_by: null
    related_decisions:
      - DEC-014
      - DEC-015
  timeline:
    proposed: 2026-02-13
    decided: 2026-02-13
    implemented: 2026-02-13
    reviewed: null
  metadata:
    decision_maker: project_agent
    confidence: high
    reversibility: moderate
    tags:
      - cognition
      - retrieval
      - evidence
      - determinism
```
<!-- CAD:END decisions-current -->

---

## Learning Notes (Added)

### Safe editing rules (format-sensitive section)

The decision list above is machine-parsed:

- tooling prefers the CAD markers (`decisions-current`),
- and extracts the first `yaml` fence within that marker block.

Avoid:
- renaming marker comments,
- inserting additional `yaml` fences inside the marker block before the actual list,
- or changing the anchor headings used as fallback.

### Recommended workflow: add/update via draft files

```powershell
node dist/cli.js dec add --from docs/examples/decision.yml
node dist/cli.js dec validate
node dist/cli.js check
```

### Keeping decisions useful over time

Two practical habits improve long-horizon value:

- Update `consequences.actual` when reality diverges from `expected` (so the record becomes evidence, not just intent).
- Use `status: superseded` + cross-links when a later decision replaces an earlier one (keeps history but prevents confusion).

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
