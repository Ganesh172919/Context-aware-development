# Goals Registry

## Purpose

This registry tracks the active goal hierarchy for this repository so agents can:
- Justify actions against explicit goals
- Resolve conflicts using priority ordering
- Detect drift (actions not serving any active goal)

---

## Goal Entry Format

```yaml
GOAL_ENTRY:
  id: GOAL-XXX
  statement: <one sentence>
  level: <primary|secondary|operational>
  parent_goal: <GOAL-XXX or null>
  status: <proposed|active|achieved|abandoned|modified>
  priority: <1-10>

  success_criteria:
    - <criterion>

  failure_modes:
    - <mode>

  non_goals:
    - exclusion: <what is explicitly out of scope>
      rationale: <why>
      reconsideration_trigger: <when to revisit>

  related_context:
    - <CTX-XXX>

  metadata:
    created: YYYY-MM-DD
    updated: YYYY-MM-DD
    owner: <who owns this goal>
    tags: [<tag>]
```

---

## Current Goals

> Tooling note: `cad` prefers the `goals-current` CAD markers around the YAML list and falls back to this heading.  
> Keep both marker comments and a stable heading for compatibility with older tooling.

<!-- CAD:BEGIN goals-current -->
```yaml
- id: GOAL-001
  statement: Build and ship ContextOS (open source) MVP for persistent, validated agent context.
  level: primary
  parent_goal: null
  status: active
  priority: 10

  success_criteria:
    - "A local Context Store exists with validated context units and an index."
    - "A CLI exists for CRUD + validation + indexing of Context/."

  failure_modes:
    - "Tooling diverges from the repository’s context templates/protocols."
    - "Context store becomes unvalidated or unindexed (retrieval reliability drops)."

  non_goals:
    - exclusion: Cloud sync, multi-user team features
      rationale: Out of scope for MVP; focus on local workflow first.
      reconsideration_trigger: "After the local MVP is stable and used in real repos."

  related_context: [CTX-005, CTX-007, CTX-008, CTX-009, CTX-010, CTX-011, CTX-012, CTX-013, CTX-014, CTX-015, CTX-016, CTX-017]

  metadata:
    created: 2026-02-06
    updated: 2026-02-06
    owner: project
    tags: [product, mvp, contextos]

- id: GOAL-002
  statement: Implement Context Store + CLI (cad) for Context/ context units.
  level: secondary
  parent_goal: GOAL-001
  status: achieved
  priority: 9

  success_criteria:
    - "cad supports: list/get/search/add/update/deprecate/validate/index for context units."
    - "Context units are validated against the context unit template schema."

  failure_modes:
    - "CLI writes invalid or non-parsable context."

  non_goals: []

  related_context: []

  metadata:
    created: 2026-02-06
    updated: 2026-02-06
    owner: project
    tags: [tooling, cli, context-engine]

- id: GOAL-003
  statement: Implement Goal Tracker + Decision Recorder in cad.
  level: secondary
  parent_goal: GOAL-001
  status: achieved
  priority: 8

  success_criteria:
    - "`cad goal` supports list/get/add/update/validate."
    - "`cad decision` supports list/get/add/validate."

  failure_modes:
    - "Registries diverge from schema and become unparseable."

  non_goals: []

  related_context: [CTX-008]

  metadata:
    created: 2026-02-06
    updated: 2026-02-06
    owner: project
    tags: [tooling, goals, decisions]

- id: GOAL-004
  statement: Implement Invariant Guardian checks in cad.
  level: secondary
  parent_goal: GOAL-001
  status: achieved
  priority: 7

  success_criteria:
    - "`cad inv` supports list/get/validate/check."
    - "`cad inv check` fails on invalid registries or Context/index.md drift."

  failure_modes:
    - "Checks are not integrated into workflows, allowing drift to accumulate."

  non_goals: []

  related_context: [CTX-009]

  metadata:
    created: 2026-02-06
    updated: 2026-02-06
    owner: project
    tags: [tooling, invariants, checks]

- id: GOAL-005
  statement: Implement Component Registry tooling in cad.
  level: secondary
  parent_goal: GOAL-001
  status: achieved
  priority: 6

  success_criteria:
    - "`cad comp` supports list/get/search/add/update/validate."
    - "`cad inv check` includes component registry validation."

  failure_modes:
    - "Components exist without being registered (INV-003) due to lack of workflow integration."

  non_goals: []

  related_context: [CTX-010]

  metadata:
    created: 2026-02-06
    updated: 2026-02-06
    owner: project
    tags: [tooling, components, registry]

- id: GOAL-006
  statement: Implement Iteration Memory tooling in cad.
  level: secondary
  parent_goal: GOAL-001
  status: achieved
  priority: 5

  success_criteria:
    - "Iterations/ exists with index + per-iteration records."
    - "`cad iter` supports start/end/list/get/validate/index."

  failure_modes:
    - "Iteration records are not used, causing continuity loss and rework."

  non_goals: []

  related_context: [CTX-011]

  metadata:
    created: 2026-02-06
    updated: 2026-02-06
    owner: project
    tags: [tooling, iteration, memory]

- id: GOAL-007
  statement: Implement context package retrieval (`cad ctx package`) for minimal, budgeted context loading.
  level: secondary
  parent_goal: GOAL-001
  status: achieved
  priority: 4

  success_criteria:
    - "`cad ctx package` supports goal- and task-driven retrieval with a character budget."
    - "`cad ctx package` outputs one-line summaries and optional YAML for prompt injection."

  failure_modes:
    - "Package selection is noisy or misses core context."
    - "Budget enforcement is unreliable, causing context overload."

  non_goals: []

  related_context: [CTX-012]

  metadata:
    created: 2026-02-06
    updated: 2026-02-06
    owner: project
    tags: [tooling, context, retrieval]

- id: GOAL-008
  statement: Implement VS Code extension scaffold (`context-ide`) for core ContextOS workflows.
  level: secondary
  parent_goal: GOAL-001
  status: achieved
  priority: 3

  success_criteria:
    - "A VS Code extension scaffold exists that runs `cad inv check` from the command palette."
    - "The extension can search context units and build context packages by shelling out to `cad`."
    - "`npm run vscode:build` compiles the extension to `context-ide/vscode/out/`."

  failure_modes:
    - "Extension duplicates cad logic and drifts."
    - "CLI resolution fails in common workspace layouts."

  non_goals: []

  related_context: [CTX-013]

  metadata:
    created: 2026-02-06
    updated: 2026-02-06
    owner: project
    tags: [tooling, ide, vscode]

- id: GOAL-009
  statement: Implement local analytics/observability metrics (`cad metrics`).
  level: secondary
  parent_goal: GOAL-001
  status: achieved
  priority: 3

  success_criteria:
    - "`cad metrics` summarizes context/goals/decisions/components/iterations and emits actionable warnings."

  failure_modes:
    - "No easy way to detect drift or overdue reviews."

  non_goals: []

  related_context: [CTX-014]

  metadata:
    created: 2026-02-06
    updated: 2026-02-06
    owner: project
    tags: [tooling, analytics, metrics]

- id: GOAL-010
  statement: Implement semantic-ish vector search over context units (`cad ctx semsearch`).
  level: secondary
  parent_goal: GOAL-001
  status: achieved
  priority: 3

  success_criteria:
    - "`cad ctx semsearch` ranks context units by vector similarity with no external dependencies."

  failure_modes:
    - "Retrieval relies only on brittle substring matching."

  non_goals: []

  related_context: [CTX-015]

  metadata:
    created: 2026-02-06
    updated: 2026-02-06
    owner: project
    tags: [tooling, embeddings, retrieval]

- id: GOAL-011
  statement: Implement portable bundle sharing (`cad bundle export/import`) for multi-agent handoff.
  level: secondary
  parent_goal: GOAL-001
  status: achieved
  priority: 3

  success_criteria:
    - "`cad bundle export/import` supports non-destructive import with conflict detection."

  failure_modes:
    - "No supported way to share registries across agents without a server."

  non_goals: []

  related_context: [CTX-016]

  metadata:
    created: 2026-02-06
    updated: 2026-02-06
    owner: project
    tags: [tooling, sharing, bundle]

- id: GOAL-012
  statement: Implement a minimal Agent SDK (`src/cad-sdk/`) for programmatic ContextOS integration.
  level: secondary
  parent_goal: GOAL-001
  status: achieved
  priority: 3

  success_criteria:
    - "`src/cad-sdk/ContextProvider` mirrors `cad ctx package` retrieval for agent integrations."

  failure_modes:
    - "Integrations require shelling out to the CLI or duplicating logic."

  non_goals: []

  related_context: [CTX-017]

  metadata:
    created: 2026-02-06
    updated: 2026-02-06
    owner: project
    tags: [tooling, sdk, agent, integration]

- id: GOAL-013
  statement: Operationalize adoption signals with deterministic, committed evidence artifacts.
  level: operational
  parent_goal: GOAL-001
  status: proposed
  priority: 9

  success_criteria:
    - "Iterations/units contains at least three completed iteration records linked to valid goal/decision/context/component ids."
    - "Committed fixture datasets exist for retrieval feedback, task sessions, and productivity events."
    - "`npm run adoption:check` passes on a clean checkout."

  failure_modes:
    - "Adoption metrics remain zero due to missing iteration/session/feedback artifacts."
    - "Adoption checks are non-deterministic or depend on local-only files."

  non_goals:
    - exclusion: Add remote telemetry or cloud analytics
      rationale: This cycle is local-first and reproducible by design.
      reconsideration_trigger: "Revisit only after local deterministic workflows are stable and adoption baselines are sustained."

  related_context: [CTX-011, CTX-014]

  metadata:
    created: 2026-02-11
    updated: 2026-02-11
    owner: project
    tags: [adoption, reliability, metrics, reproducibility]

- id: GOAL-014
  statement: Harden documentation governance to Sprint-B blocking with zero frontmatter findings.
  level: operational
  parent_goal: GOAL-001
  status: proposed
  priority: 8

  success_criteria:
    - "CI runs `npm run docs:verify` as a blocking gate (no continue-on-error)."
    - "All active docs include required frontmatter fields."
    - "Generated docs and health scorecard artifacts are in sync."

  failure_modes:
    - "Docs checks stay advisory-only, allowing drift and stale claims."
    - "Frontmatter coverage remains incomplete, blocking sprint-c readiness."

  non_goals:
    - exclusion: Introduce sprint-c full blocking in this cycle
      rationale: Sprint-B hardening is the scoped step for this release window.
      reconsideration_trigger: "Revisit after sprint-b remains stable across multiple CI cycles."

  related_context: [CTX-013, CTX-014]

  metadata:
    created: 2026-02-11
    updated: 2026-02-11
    owner: project
    tags: [governance, docs, ci, release-hardening]

- id: GOAL-015
  statement: Ship v0.5 hardening release candidate with additive-only compatibility guarantees.
  level: operational
  parent_goal: GOAL-001
  status: proposed
  priority: 8

  success_criteria:
    - "Release candidate passes local verify, docs verify, adoption check, retrieval gates, and pack verification."
    - "CLI/SDK changes remain additive with no breaking removals."
    - "Release docs include retrieval and adoption evidence summaries."

  failure_modes:
    - "Release proceeds without end-to-end evidence gates."
    - "Behavior changes introduce compatibility regressions in CLI/SDK surfaces."

  non_goals:
    - exclusion: API freeze or v1.0 stabilization in this cycle
      rationale: v0.5 targets hardening, not final API lock-in.
      reconsideration_trigger: "Revisit when additive hardening milestones remain stable over multiple releases."

  related_context: [CTX-012, CTX-014]

  metadata:
    created: 2026-02-11
    updated: 2026-02-11
    owner: project
    tags: [release, compatibility, hardening, v0.5]
```
<!-- CAD:END goals-current -->

---

## Learning Notes (Added)

### Safe editing rules (why this file is format-sensitive)

This registry is parsed by tooling using CAD marker anchors (preferred) with a heading fallback.
Practical implications:

- keep the `<!-- CAD:BEGIN ... -->` / `<!-- CAD:END ... -->` markers stable,
- keep the `## Current Goals` heading stable,
- and keep the YAML list inside the fenced block valid.

### Recommended workflow (donâ€™t hand-edit unless you must)

```powershell
node dist/cli.js goal add --from docs/examples/goal.yml
node dist/cli.js goal validate
node dist/cli.js check
```

### Real-world hygiene: keep goals linked to context

Goals are most useful when they have at least one `related_context` entry that:

- exists locally (CTX ID is valid),
- and is scoped so retrieval can surface it for goal-related tasks.

If you see goals with missing/broken links, run:

```powershell
node dist/cli.js goal doctor --format text
```
