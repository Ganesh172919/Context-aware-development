---
doc_id: DOC-HANDBOOK-INDEX
owner: ContextOS Maintainers
audience:
  - engineer
  - contributor
  - maintainer
  - stakeholder
status: active
last_verified: 2026-03-22
review_cycle_days: 30
source_of_truth: narrative
depends_on:
  - README.md
  - docs/README.md
  - docs/ARCHITECTURE.md
  - docs/DEVELOPER_GUIDE.md
---

# ContextOS Handbook

This handbook is the implementation-backed guide to the repository.
It is designed to answer four practical questions:

1. What is ContextOS and what problem does it solve?
2. How is the system put together and how does data move through it?
3. How do I run it locally, integrate it, and extend it safely?
4. What is stable today, what is still evolving, and what should improve next?

The handbook is intentionally split into focused files so contributors can read linearly or jump straight to the topic they need.

## Handbook Map

| File | Purpose |
| --- | --- |
| `docs/handbook/OVERVIEW.md` | Product overview, target audience, key features, and real-world use cases. |
| `docs/handbook/ARCHITECTURE.md` | System topology, data flow, storage model, and stability boundaries. |
| `docs/handbook/INSTALLATION.md` | End-to-end local setup, environment preparation, and first-run validation. |
| `docs/handbook/CONFIGURATION.md` | Project manifest, environment variables, secrets, cache policy, and local stack config. |
| `docs/handbook/MODULES.md` | Module-by-module repository guide across `src/`, workspaces, cloud apps, and tooling. |
| `docs/handbook/CLI_SDK_REFERENCE.md` | High-value CLI commands, SDK entrypoints, and integration patterns. |
| `docs/handbook/WORKFLOW_SIMULATION.md` | Simulated execution flow from developer request to run artifacts and optimization output. |
| `docs/handbook/DEVELOPER_GUIDE.md` | Customization, extension, coding standards, and safe change patterns. |
| `docs/handbook/TESTING.md` | Test strategy, quality gates, verification matrix, and contributor expectations. |
| `docs/handbook/DEPLOYMENT.md` | Release surfaces, container deployment, and operational health checks. |
| `docs/handbook/DEPENDENCIES.md` | Dependencies, toolchain choices, versions, and compatibility notes. |
| `docs/handbook/TROUBLESHOOTING.md` | Common setup and runtime failures with concrete fixes. |
| `docs/handbook/LIMITATIONS_AND_ROADMAP.md` | Known limitations, rough edges, risks, and a forward roadmap. |

## Recommended Reading Paths

### New contributor

Read these first:

1. `docs/handbook/OVERVIEW.md`
2. `docs/handbook/INSTALLATION.md`
3. `docs/handbook/WORKFLOW_SIMULATION.md`
4. `docs/handbook/MODULES.md`

### Feature engineer

Read these first:

1. `docs/handbook/ARCHITECTURE.md`
2. `docs/handbook/MODULES.md`
3. `docs/handbook/DEVELOPER_GUIDE.md`
4. `docs/handbook/TESTING.md`

### Integrator

Read these first:

1. `docs/handbook/CLI_SDK_REFERENCE.md`
2. `docs/handbook/CONFIGURATION.md`
3. `docs/handbook/DEPENDENCIES.md`
4. `docs/handbook/TROUBLESHOOTING.md`

### Maintainer or release owner

Read the full set, then keep these close:

1. `docs/handbook/TESTING.md`
2. `docs/handbook/DEPLOYMENT.md`
3. `docs/handbook/LIMITATIONS_AND_ROADMAP.md`

## Relationship To The Rest Of `docs/`

The handbook is the guided narrative.
The rest of `docs/` remains the deeper reference layer:

- `docs/CLI_REFERENCE.md` is the command-level CLI catalog.
- `docs/API_REFERENCE.md` is the export-level SDK catalog.
- `docs/SCHEMA_REFERENCE.md` covers schema and storage formats.
- `docs/IMPLEMENTATION_DEEP_DIVE.md` is the deeper engineering spine map.
- `docs/TROUBLESHOOTING.md` contains additional targeted issue notes outside the handbook.
- `docs/eval/README.md` covers retrieval evaluation assets and baselines.

## Scope

This handbook documents the full repository, but it is explicit about support levels:

- Stable product spine: root `cad` CLI, TypeScript SDK, runtime stores, retrieval engine, local-agent run flow.
- Optional secondary surfaces: cloud control plane, VS Code extension, documentation website.
- Experimental surfaces: Python labs runtime, some agent orchestration paths, daemon-driven UX, and selected planning or automation helpers.

That distinction matters because the repo is intentionally broader than the stable public contract.
