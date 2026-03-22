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

This section is intentionally candid.
The repository is active and capable, but it is broader than its stable public contract.
Knowing the limits is part of using or extending it safely.

## Current Limitations

### 1. The stable contract is smaller than the repository

The repo contains many active lanes, but the stable product promise is centered on:

- the root `cad` CLI
- the TypeScript SDK
- repository-backed stores and `.cad/` runtime artifacts

That means the codebase can feel larger than the set of surfaces most users should rely on.

### 2. Several visible areas are still experimental

Examples include:

- `src/agent/kernel/`
- advanced autonomous-agent paths
- daemon-backed IDE behaviors
- selected runner and workflow automation paths
- the Python runtime in `platform/`

These areas are useful, but they are not yet equivalent in stability to the root CLI/SDK lane.

### 3. Cloud complexity is higher than local-core complexity

The stable local product only needs Node, npm, and Git.
The cloud-local path adds:

- Docker
- Supabase tooling
- multiple services
- generated environment files
- health checks
- worker and runner coordination

That is a meaningful operational jump.

### 4. Local coordination is file-backed, not distributed

Leases, task sessions, run artifacts, and caches are file-backed.
This is a strength for local reproducibility, but it is not a substitute for a distributed multi-tenant coordination system.

### 5. Cloud API evolution still carries compatibility drag

The repository explicitly points new feature work toward newer cloud contracts, but older cloud generations still exist in the tree.
That increases maintenance and documentation surface area.

### 6. Scalability should be treated as measured, not assumed

The repository includes benchmarks and regression checks, but retrieval size growth, cache behavior under stress, and worker throughput still need continuous measurement.

### 7. Windows and constrained shells remain a practical risk area

The codebase already includes Windows- and sandbox-specific mitigations.
That is a sign that path, spawn, symlink, and environment behavior can still be a source of friction.

## Known Rough Edges

These are repo-observable rough edges, not external issue-tracker claims:

- onboarding can be confusing because multiple product lanes coexist in one repo
- local stack startup depends on detached processes and health checks, which are operationally fragile compared to pure in-process workflows
- retrieval quality depends heavily on the quality of authored context, goals, and components
- some secondary surfaces move faster than the stable docs and SDK expectations
- production guidance is stronger for the root package than for runner-fleet or larger hosted operations

## Incomplete Or Still-Evolving Areas

### Runner and daemon hardening

The runner path exists and is functional, but the broader team-scale or fleet-scale operating model is still less mature than the local-core path.

### Cloud contract convergence

The cloud lane would benefit from a tighter migration story and less compatibility overhead across generations.

### Experimental-to-stable promotion path

Some capabilities exist in experimental form but do not yet have a crisp graduation path into the stable CLI/SDK contract.

### Docs unification across lanes

The handbook improves discoverability, but secondary-lane docs and stable-lane docs still require disciplined upkeep to remain equally clear.

## Performance And Scalability Concerns

### Retrieval growth

As the number of context units and registries grows:

- package-building latency can increase
- budget pressure can increase
- weak metadata quality becomes more costly

### Cache correctness and freshness

Caches are a performance strength, but they add risk if:

- invalidation is misunderstood
- `read-only` mode is forgotten
- contributors treat cache artifacts as if they were source data

### Local stack startup cost

The optional cloud lane introduces:

- more processes
- more health checks
- more configuration
- more startup failure modes

That is acceptable for an optional secondary lane, but it is still a productivity cost.

### Hosted throughput and observability

Broader adoption of the cloud lane would put pressure on:

- worker throughput
- runner coordination
- artifact retention strategy
- service health visibility

## Risk Register

### Product risk

If stable and experimental boundaries blur, downstream users will treat unstable surfaces as supported contracts.

### Engineering risk

If new features bypass shared modules and duplicate behavior, the CLI, SDK, and secondary surfaces will drift apart.

### Operational risk

If local stack diagnostics remain implicit, cloud-local startup failures will stay harder to recover from than they need to be.

### Documentation risk

If docs are not updated alongside behavior changes, the size of the repo will magnify contributor confusion.

### Performance risk

If retrieval and cache behavior are not continuously measured, regressions will look like "bad prompting" when they are actually systems issues.

## Production-Readiness Gaps

These are the main areas that still need strengthening for a broader production story:

- clearer cloud deployment and rollback playbooks
- stronger runner operational guidance
- more explicit health and observability recommendations for hosted services
- continued retrieval benchmarking at larger scales
- a simpler onboarding story that keeps the stable product spine obvious

## Roadmap

### Near-term priorities

- keep the CLI-first product spine polished and well tested
- keep the handbook and generated references in sync with actual behavior
- improve local stack diagnostics and startup recovery
- continue tightening retrieval evaluation, tuning, and feedback loops

### Medium-term priorities

- reduce cloud contract/version complexity
- harden runner and daemon workflows
- improve extension and cloud wrappers without forking core behavior
- make stable-vs-experimental boundaries even more explicit in code and docs

### Long-term opportunities

- richer production deployment guidance for teams and runner fleets
- stronger multi-user or distributed coordination primitives where justified
- better hosted observability and artifact-management strategy
- promotion of selected experimental capabilities into stable contracts once they are proven

## Suggested Strategic Themes

1. Product spine hardening
   Focus on retrieval, local-agent runs, optimization, and task-session coherence.
2. Contract clarity
   Keep stable CLI/SDK behavior explicit and isolate experimental APIs.
3. Cloud simplification
   Converge on the active cloud contract and reduce compatibility drag.
4. Contributor experience
   Make the repo feel smaller by improving navigation, docs, and module discipline.
5. Operational maturity
   Expand deployment validation, health visibility, and recovery guidance for the optional hosted lane.

## What Should Improve First

If only a few investments can be made next, the highest-leverage ones are:

- better retrieval quality instrumentation
- better local stack diagnostics
- sharper stable-vs-experimental labeling
- clearer runner and cloud deployment guidance

Those improvements would raise both contributor confidence and product maturity.
