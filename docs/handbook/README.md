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

This handbook is the comprehensive, structured path through the repository for developers who need one coherent explanation of how ContextOS works, how to run it, and how to extend it safely.

## Reading Order

1. `docs/handbook/OVERVIEW.md`
2. `docs/handbook/ARCHITECTURE.md`
3. `docs/handbook/INSTALLATION.md`
4. `docs/handbook/CONFIGURATION.md`
5. `docs/handbook/MODULES.md`
6. `docs/handbook/CLI_SDK_REFERENCE.md`
7. `docs/handbook/WORKFLOW_SIMULATION.md`
8. `docs/handbook/DEVELOPER_GUIDE.md`
9. `docs/handbook/TESTING.md`
10. `docs/handbook/DEPLOYMENT.md`
11. `docs/handbook/DEPENDENCIES.md`
12. `docs/handbook/TROUBLESHOOTING.md`
13. `docs/handbook/LIMITATIONS_AND_ROADMAP.md`

## What This Handbook Covers

- product overview and problem statement
- target audience, features, and real-world use cases
- architecture, runtime data flow, and storage model
- local setup and configuration
- module-by-module explanation of the codebase
- CLI and SDK usage
- step-by-step workflow simulation
- extension and customization guidance
- testing, deployment, troubleshooting, and support boundaries
- limitations, known risks, and roadmap recommendations

## How This Relates To Existing Docs

Use the handbook as the primary guided path.
Use the rest of `docs/` as deeper topic references:

- `docs/CLI_REFERENCE.md` for command-by-command help
- `docs/API_REFERENCE.md` for export-level SDK reference
- `docs/SCHEMA_REFERENCE.md` for store and schema details
- `docs/IMPLEMENTATION_DEEP_DIVE.md` for a code-oriented product spine map
- `docs/TROUBLESHOOTING.md` for additional issue-specific notes

## Recommended Entry Points By Role

- new contributor: start with `OVERVIEW`, `INSTALLATION`, `WORKFLOW_SIMULATION`
- feature engineer: start with `ARCHITECTURE`, `MODULES`, `DEVELOPER_GUIDE`
- integrator: start with `CLI_SDK_REFERENCE`, `CONFIGURATION`, `DEPENDENCIES`
- maintainer: read the full set, then use `TESTING`, `DEPLOYMENT`, and `LIMITATIONS_AND_ROADMAP`
