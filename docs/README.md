# Documentation Index (ContextOS)

This folder contains repository-wide documentation designed for:

- researchers (theory + experimental framing),
- engineers (architecture + API + workflows),
- stakeholders (roadmap + risk management + open-source readiness).

## Read Me First

1. `docs/ARCHITECTURE.md` — system overview, data flows, and module boundaries.
2. `docs/CLI_REFERENCE.md` — complete `cad` CLI reference with examples.
3. `docs/SCHEMA_REFERENCE.md` — canonical data model and storage formats.
4. `docs/DEVELOPER_GUIDE.md` — dev setup, workflow, and extension development.
5. `docs/BOOTSTRAP.md` — how to bootstrap ContextOS in a new repository.
6. `docs/THEORY_OVERVIEW.md` — summary of the research concepts and protocols.

## Reproducibility and Research

- `docs/REPRODUCIBILITY.md` — reproducibility procedure and what is deterministic.
- `docs/EXPERIMENTS.md` — experiment tracking guidance (iteration records + decision logs).
- `docs/experiment-logs/` — baseline and experiment snapshots (append-only logs).

## Productization and Governance

- `docs/QUALITY_REVIEW.md` — code quality review + feasible improvements.
- `docs/ROADMAP.md` — long-term research + product roadmap, risks, ethics, compliance.
- `docs/BENCHMARKING.md` — suggested benchmarking procedures (no benchmark harness yet).
- `docs/DEPLOYMENT.md` — packaging and release surfaces (current workflow).
- `docs/RELEASE.md` — maintainer release steps (tags → GitHub Actions → npm publish).
- `CHANGELOG.md` — versioned change history (root).
- `CONTRIBUTING.md` — contribution guidelines (root).
- `SECURITY.md` — security reporting expectations (root).
- `CODE_OF_CONDUCT.md` — community standards (root).

## Examples

Validated example inputs for `cad ... add` workflows:

- `docs/examples/context-unit.yml`
- `docs/examples/goal.yml`
- `docs/examples/decision.yml`
- `docs/examples/component.yml`
- `docs/examples/iteration.yml`
- `docs/examples/bundle.json`

## Repository Navigation (Recommended)

- `docs/REPO_TOUR.md` — narrative walkthrough of the repo and how the pieces fit.
- `docs/FILE_CATALOG.md` — “what is this file/folder?” reference + safe editing rules.
- `docs/THEORY_TO_PRACTICE.md` — maps research concepts to `cad` workflows and code.
- `docs/LEARNING_PATH.md` — step-by-step learning modules + hands-on exercises.
- `docs/EDGE_CASES.md` — real failure modes and format-sensitive pitfalls.
- `docs/TROUBLESHOOTING.md` — common errors and quick fixes.
- `docs/VSCODE_EXTENSION.md` — extension architecture, build, debug, configuration.
- `docs/CI_CD.md` — CI gates, packaging verification, and release automation.
- `docs/GLOSSARY.md` — repo-specific vocabulary.
