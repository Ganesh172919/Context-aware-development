---
doc_id: DOC-OPS-HEALTH
owner: ContextOS Maintainers
audience:
  - maintainer
  - stakeholder
  - engineer
status: active
last_verified: 2026-02-10
review_cycle_days: 30
source_of_truth: hybrid
depends_on:
  - docs/ops/docs-baseline-2026-02.json
  - docs/DOCS_GOVERNANCE.md
---

# Documentation Health Scorecard

This scorecard is generated from docs checks and traceability coverage snapshots.

## Generated Scorecard

<!-- BEGIN GENERATED:docs-health-scorecard -->

Snapshot period: **2026-02**

| Metric                         | Value   |
| ------------------------------ | ------- |
| Total docs scanned             | 37      |
| Broken internal links          | 0       |
| Open stale-claim findings      | 0       |
| Critical orphan docs           | 0       |
| Frontmatter findings           | 0       |
| Traceability combined coverage | 100.00% |

## Notes

- Frontmatter and traceability SLA checks remain advisory in sprint-a.
- Link, anchor, and generated-drift checks are configured for blocking in sprint-b.
- Use `npm run docs:report` to refresh this scorecard and baseline artifact.
<!-- END GENERATED:docs-health-scorecard -->

---

## Learning Notes (Added)

### How to interpret the scorecard

This artifact is meant to answer two questions quickly:

1. “Is the documentation system currently coherent (links/anchors/generation)?”
2. “Are governance targets (frontmatter + traceability coverage) being met?”

When a metric changes, treat it like a regression signal:

- investigate the commit/PR that introduced it,
- fix the root cause (not the symptom),
- and refresh the artifact via `npm run docs:report`.
