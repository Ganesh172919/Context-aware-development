---
doc_id: DOC-HUB-STAKEHOLDERS
owner: ContextOS Maintainers
audience:
  - stakeholder
  - maintainer
status: active
last_verified: 2026-02-10
review_cycle_days: 45
source_of_truth: narrative
depends_on:
  - docs/ROADMAP.md
  - docs/QUALITY_REVIEW.md
  - docs/DEPLOYMENT.md
---

# Stakeholder Hub

Use this path for roadmap clarity, risk visibility, governance, and release readiness.

## Primary Path (<=10 links)

1. `README.md`
2. `docs/ROADMAP.md`
3. `docs/QUALITY_REVIEW.md`
4. `docs/DEPLOYMENT.md`
5. `docs/RELEASE.md`
6. `docs/CI_CD.md`
7. `docs/DOCS_GOVERNANCE.md`
8. `docs/ops/docs-health.md`
9. `CHANGELOG.md`

## Decision Signals

- Release gate health: `npm run local:verify`
- Documentation health: `npm run docs:report`
- Retrieval quality trends: `docs/eval/latest/` + regression scripts
- Adoption readiness: `npm run adoption:check`
