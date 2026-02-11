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
2. `docs/CLI_REFERENCE.md` - complete `cad` CLI reference with generated help snapshots.
3. `docs/SCHEMA_REFERENCE.md` - canonical data model and storage formats.
4. `docs/API_REFERENCE.md` - SDK surface and generated export inventory.
5. `docs/DEVELOPER_GUIDE.md` - dev setup, workflow, extension development.
6. `docs/CONFIGURATION.md` - runtime/configuration controls and profile settings.
7. `docs/THEORY_OVERVIEW.md` - research concepts and protocol framing.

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
- `docs/FILE_CATALOG.md` - path-level reference plus safe editing rules.
- `docs/FILE_INVENTORY.md` - generated repo-wide index of files (editability status + summaries).
- `docs/THEORY_TO_PRACTICE.md` - research concepts mapped to `cad` workflows.
- `docs/LEARNING_PATH.md` - step-by-step learning modules.
- `docs/EDGE_CASES.md` - failure modes and format-sensitive pitfalls.
- `docs/TROUBLESHOOTING.md` - common errors and quick fixes.
- `docs/VSCODE_EXTENSION.md` - extension architecture and command bridge.
- `docs/GLOSSARY.md` - repo vocabulary.
