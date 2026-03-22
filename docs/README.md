---
doc_id: DOC-INDEX
owner: ContextOS Maintainers
audience:
  - researcher
  - engineer
  - stakeholder
status: active
last_verified: 2026-02-10
review_cycle_days: 30
source_of_truth: narrative
depends_on:
  - docs/hubs/researchers.md
  - docs/hubs/engineers.md
  - docs/hubs/stakeholders.md
---

# Documentation Index (ContextOS)

This folder is the authoritative map for ContextOS documentation across three audiences:

- researchers (theory and experiment framing),
- engineers (architecture, APIs, workflows, CI),
- stakeholders (roadmap, risks, governance, release readiness).

## Audience Hubs

Start here for audience-specific paths:

- `docs/hubs/researchers.md`
- `docs/hubs/engineers.md`
- `docs/hubs/stakeholders.md`

## Read Me First

1. `docs/ARCHITECTURE.md` - system overview, deterministic data flows, module boundaries.
2. `docs/IMPLEMENTATION_DEEP_DIVE.md` - code-level walkthrough of CLI composition, runtime state, retrieval flow, and local run artifacts.
3. `docs/CLI_REFERENCE.md` - complete `cad` CLI reference with generated help snapshots.
4. `docs/SCHEMA_REFERENCE.md` - canonical data model and storage formats.
5. `docs/API_REFERENCE.md` - SDK surface and generated export inventory.
6. `docs/DEVELOPER_GUIDE.md` - dev setup, workflow, extension development.
7. `docs/CONFIGURATION.md` - runtime/configuration controls and profile settings.
8. `docs/THEORY_OVERVIEW.md` - research concepts and protocol framing.

## Comprehensive Handbook

For a structured, multi-file walkthrough that covers setup, architecture, modules, workflows, testing, deployment, troubleshooting, and roadmap, start with:

- `docs/handbook/README.md`

## Reproducibility and Research

- `docs/REPRODUCIBILITY.md` - reproducibility procedure and deterministic behavior notes.
- `docs/EXPERIMENTS.md` - experiment workflow (iterations, decisions, metrics).
- `docs/eval/README.md` - retrieval eval suites, baselines, and regression workflow.
- `docs/experiment-logs/README.md` - append-only experiment log policy and index.
- `docs/experiment-logs/2026-02-07_baseline.md` - baseline experiment snapshot.
- `docs/traceability/README.md` - theory/metric to operations traceability inputs.
- `docs/traceability/TRACEABILITY_MATRIX.md` - generated traceability matrix.

## Productization and Governance

- `docs/QUALITY_REVIEW.md` - quality assessment and implementation status.
- `docs/NEXT_GEN_PRODUCT_PLAN.md` - launch-oriented product plan based on the 2026-03-22 repo audit.
- `docs/ROADMAP.md` - product and research roadmap, risks, ethics, compliance.
- `docs/BENCHMARKING.md` - benchmarking procedures using `cad perf bench`.
- `docs/DEPLOYMENT.md` - release surfaces and packaging strategy.
- `docs/RELEASE.md` - maintainer release steps (tags to GitHub Actions to npm publish).
- `docs/CI_CD.md` - CI gates and release automation.
- `docs/DOCS_STANDARDS.md` - docs standards and generated-block rules.
- `docs/DOCS_GOVERNANCE.md` - ownership, SLA, phased docs-check enforcement.
- `docs/ops/docs-baseline-2026-02.json` - baseline docs-system audit artifact.
- `docs/ops/docs-health.md` - generated docs-system scorecard.
- `CHANGELOG.md` - versioned change history (root).
- `CONTRIBUTING.md` - contribution guidelines (root).
- `SECURITY.md` - security reporting expectations (root).
- `CODE_OF_CONDUCT.md` - community standards (root).

## Examples

Validated and runnable examples:

- schema input examples for `cad ... add` workflows in `docs/examples/`.
- CLI output examples in `docs/examples/cli/`.
- schema valid/invalid pairs in `docs/examples/schemas/`.

## Repository Navigation (Recommended)

- `docs/REPO_TOUR.md` - narrative repo walkthrough.
- `docs/IMPLEMENTATION_DEEP_DIVE.md` - detailed engineering map of entrypoints, runtime artifacts, and extension points.
- `docs/handbook/README.md` - guided handbook covering the project end to end for contributors and integrators.
- `docs/FILE_CATALOG.md` - path-level reference plus safe editing rules.
- `docs/FILE_INVENTORY.md` - generated repo-wide index of files (editability status + summaries).
- `docs/THEORY_TO_PRACTICE.md` - research concepts mapped to `cad` workflows.
- `docs/LEARNING_PATH.md` - step-by-step learning modules.
- `docs/EDGE_CASES.md` - failure modes and format-sensitive pitfalls.
- `docs/TROUBLESHOOTING.md` - common errors and quick fixes.
- `docs/VSCODE_EXTENSION.md` - extension architecture and command bridge.
- `docs/GLOSSARY.md` - repo vocabulary.

---

## Learning Notes (Added)

### How to use this docs set effectively

This repo has two “documentation layers”:

- `docs/` is narrative onboarding + engineering reference.
- `agent-cognition-research/` is cognitive infrastructure (protocols/registries/templates) meant to actively shape agent behavior.

If youâ€™re an engineer trying to _change the system_, read `docs/` first and use research infrastructure as a spec/control plane.
If youâ€™re studying the _theory_, start in `agent-cognition-research/` and then inspect how the CLI implements the ideas.

### A fast troubleshooting path

When something fails, these docs typically map to the failure class:

- parse/format breakage: `docs/EDGE_CASES.md`
- common command errors: `docs/TROUBLESHOOTING.md`
- “why did `cad check` fail?”: `docs/ARCHITECTURE.md` + `docs/SCHEMA_REFERENCE.md`
- unexpected retrieval results: `docs/THEORY_TO_PRACTICE.md` + `docs/eval/README.md`

### Study exercises (pick one)

1. Run a retrieval eval and read the report schema:

```powershell
node dist/cli.js ctx eval --suite docs/eval/suites/retrieval-core.yml --mode package --top-k 10 --json --out docs/eval/latest/retrieval-report.json
```

2. Generate a component dependency graph and inspect it:

```powershell
node dist/cli.js comp graph --format mermaid --out docs/component-graph.mmd
```
