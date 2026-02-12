---
doc_id: DOC-DOCS-GOVERNANCE
owner: ContextOS Maintainers
audience:
  - stakeholder
  - maintainer
  - engineer
status: active
last_verified: 2026-02-10
review_cycle_days: 30
source_of_truth: narrative
depends_on:
  - docs/DOCS_STANDARDS.md
  - docs/CI_CD.md
  - docs/RELEASE.md
---

# Documentation Governance (ContextOS)

This document defines ownership, review cadence, and CI enforcement policy for documentation as a managed subsystem.

## Ownership Model

- System owner: ContextOS maintainers.
- Section owner: per-doc `owner` frontmatter.
- Review responsibility: owner validates content within `review_cycle_days`.

## Review SLAs

1. Critical operational docs (`ARCHITECTURE`, `CLI_REFERENCE`, `SCHEMA_REFERENCE`, `CI_CD`, `REPRODUCIBILITY`): 30 days.
2. Governance docs (`ROADMAP`, `QUALITY_REVIEW`, `DEPLOYMENT`, `RELEASE`): 45 days.
3. Learning/onboarding docs: 60 days.

## CI Enforcement Phases

- Sprint A (advisory): all docs checks run, failures reported, non-blocking.
- Sprint B (partial blocking): broken links, anchor failures, generated drift are blocking.
- Sprint C (full blocking): frontmatter SLA and traceability coverage checks become blocking.

Current default in repository scripts:

- `docs:check` runs sprint-a mode.
- `docs:verify` runs sprint-b mode.

## Release Gating Policy

Release PRs should include a docs delta classification in the PR description:

- `no-doc-impact`
- `reference-only`
- `behavior-change`
- `governance-change`

For `behavior-change` and `governance-change`:

1. Update at least one relevant doc section.
2. Update traceability mappings when applicable.
3. Ensure generated blocks are refreshed.
4. Ensure docs checks pass for active enforcement phase.

## Traceability Policy

- Concept mappings: `docs/traceability/theory-to-cad-map.yml`
- Metric mappings: `docs/traceability/research-metrics-to-observables.yml`
- Generated matrix: `docs/traceability/TRACEABILITY_MATRIX.md`

Coverage target:

- combined mapping completeness >= 95% (blocking in sprint-c).

## Debt and Audit Controls

- Scorecard: `docs/ops/docs-health.md` (monthly refresh via `npm run docs:report`).
- Baseline report: `docs/ops/docs-baseline-2026-02.json`.
- Quarterly audit: stale claims, orphan docs, and link/anchor regressions.

## Non-Destructive Policy

This initiative must not delete or rename existing documentation files. Improvements are additive or in-place refinements only.

---

## Learning Notes (Added)

### Why governance is treated as part of architecture

ContextOS relies on “trustworthy memory”. If docs drift from code/stores, humans and agents will both make worse decisions.
The governance system exists to keep documentation:

- **auditable** (traceability mappings),
- **current** (review cycles + stale claim checks),
- **non-destructive** (history preserved),
- and **mechanically verifiable** (generated blocks + link/anchor checks).

### How to propose a governance change (practical)

If you want to change enforcement (e.g., make a check blocking):

1. Explain the failure mode youâ€™re preventing (with an example incident if possible).
2. Show the remediation path (what command fixes it).
3. Start as advisory and collect false positives.
4. Promote to blocking once noise is low and the check is deterministic.

### Traceability coverage note

Coverage is not “how many docs exist”; it is “how many key concepts/metrics have an explicit mapping to operations and artifacts”.
Low coverage typically means:

- a concept is described but has no operational enforcement yet, or
- a workflow exists but isnâ€™t documented/traceable.
