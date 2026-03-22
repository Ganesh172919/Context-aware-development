---
doc_id: DOC-HANDBOOK-LIMITATIONS-ROADMAP
owner: ContextOS Maintainers
audience:
  - engineer
  - maintainer
  - stakeholder
status: active
last_verified: 2026-03-22
review_cycle_days: 30
source_of_truth: narrative
depends_on:
  - docs/handbook/ARCHITECTURE.md
  - README.md
  - docs/ROADMAP.md
  - docs/NEXT_GEN_PRODUCT_PLAN.md
---

# Limitations, Known Risks, And Roadmap

## Current Limitations

### 1. Stable surface is narrower than the repository size suggests

The repository contains many active directories, but not all of them are equally stable.
This can make onboarding harder because the codebase is larger than the current root support promise.

### 2. Several important lanes are explicitly experimental

Examples:

- `src/agent/kernel/`
- advanced autonomous agent path
- daemon-backed IDE behavior
- runner daemon flows
- workflow scheduling surface
- Python runtime lane under `platform/`

These are visible and useful, but they should not be treated as fully stable contracts.

### 3. Cloud API surface spans multiple generations

The repository still carries older cloud/versioned compatibility surfaces while directing new feature work toward Cloud v3.
That increases maintenance and documentation complexity.

### 4. Local cloud development has heavier prerequisites than the core CLI lane

The core product works with Node, npm, and Git.
The cloud-local experience also needs Docker, Supabase support, and additional process orchestration.

### 5. Runtime coordination is local-first, not a full distributed control plane

Leases, sessions, caches, and run artifacts are file-backed.
That is a strength for local reproducibility, but it is not the same as a distributed multi-tenant runtime architecture.

### 6. Scalability should be treated as measured, not assumed

The repository includes benchmarks and regression checks, but large-repository and high-concurrency behavior still need continuous measurement rather than blanket assumptions.

### 7. Windows and constrained-shell environments remain an operational risk area

The test setup and codebase include specific mitigations for platform quirks, which is a sign that path, spawn, or environment differences can still matter.

## Known Rough Edges

These are not external issue-tracker statements; they are the main rough edges implied by the current repository structure and labels:

- experimental surfaces may evolve faster than the stable docs and SDK expectations
- local stack startup depends on detached process management and health checks, which can be brittle on some machines
- cloud-local workflows require more tooling alignment than the core CLI path
- contributor confusion risk is high because multiple product lanes coexist in one repo

## Incomplete Or Still-Evolving Areas

- more mature guidance for distributed or team-scale runner deployments
- tighter separation and migration story between old and new cloud API versions
- clearer production hardening story for experimental daemon and workflow automation surfaces
- continued retrieval tuning and context-quality feedback loops

## Architectural Risks

- too many active lanes can dilute the release bar if boundaries are not maintained
- public CLI/SDK contracts can drift if features are added without test and docs updates
- runtime artifacts may become harder to reason about if ownership rules are relaxed
- cloud-only concerns could leak into the local-first path if not kept isolated

## Performance And Scalability Concerns

- retrieval quality and latency depend on corpus size and profiling discipline
- cache behavior must stay predictable to avoid hidden correctness or performance surprises
- local stack orchestration introduces more moving processes and more startup failure modes
- broader adoption will increase pressure on cloud worker throughput, runner coordination, and observability

## What Should Improve Next

### Near-term improvements

- keep the CLI-first launch path polished and well tested
- improve discoverability between stable and experimental surfaces
- continue tightening retrieval eval, tuning, and optimization loops
- make local stack diagnostics more explicit and easier to recover from

### Medium-term improvements

- reduce cloud versioning complexity
- harden runner and daemon workflows
- improve docs coherence across the root lane and secondary lanes
- simplify onboarding for contributors entering the repo for the first time

### Long-term opportunities

- richer production deployment guidance for runner fleets
- stronger multi-user coordination primitives where needed
- better observability and scaling models for hosted execution paths
- more explicit productization of currently experimental modules

## Suggested Roadmap Themes

1. Product spine hardening
   Focus on retrieval, local runs, optimization, and task-session coherence.
2. Contract clarity
   Keep stable CLI/SDK behavior explicit and keep experimental APIs isolated.
3. Cloud simplification
   Converge on the active cloud contract and reduce compatibility drag.
4. Contributor experience
   Keep the handbook, tests, and module boundaries aligned so the repo feels smaller than it is.
5. Production readiness
   Expand deployment validation, observability, and operational recovery guidance for cloud and runner lanes.
