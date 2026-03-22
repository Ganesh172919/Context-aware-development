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

## Primary Path (max 10 links)

1. `README.md`
2. `docs/NEXT_GEN_PRODUCT_PLAN.md`
3. `docs/ROADMAP.md`
4. `docs/QUALITY_REVIEW.md`
5. `docs/DEPLOYMENT.md`
6. `docs/RELEASE.md`
7. `docs/CI_CD.md`
8. `docs/DOCS_GOVERNANCE.md`
9. `docs/ops/docs-health.md`
10. `CHANGELOG.md`

## Decision Signals

- Release gate health: `npm run local:verify`
- Documentation health: `npm run docs:report`
- Retrieval quality trends: `docs/eval/latest/` + regression scripts
- Adoption readiness: `npm run adoption:check`

---

## Learning Notes (Added)

### How to interpret “health signals” in this repo

Stakeholder-relevant confidence is intentionally mechanical:

- If `npm run local:verify` passes, the repo is consistent on schemas, drift checks, tests, docs gates, evals, and packaging.
- If retrieval regression gates pass, changes did not degrade the committed baselines beyond configured thresholds.
- If adoption checks pass, the “usage signals” (iterations, task sessions, feedback capture) are being produced as expected.

### Practical questions to ask on a release candidate

- What changed in default behavior (especially retrieval strategy defaults)?
- What evidence artifacts were produced for this PR/release (links in the PR template)?
- Are there any known “advisory-only” gates that should be promoted to blocking?
- What is the rollback plan if a regression is discovered after publish?
