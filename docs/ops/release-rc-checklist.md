---
doc_id: DOC-RELEASE-RC-CHECKLIST
owner: ContextOS Maintainers
audience:
  - maintainer
status: active
last_verified: 2026-02-11
review_cycle_days: 30
source_of_truth: narrative
depends_on:
  - docs/RELEASE.md
  - docs/CI_CD.md
---

# Release Candidate Checklist (Template)

Use this as the checklist body for each release candidate PR.

## Inputs

- Version: `vX.Y.Z`
- Cut date: `YYYY-MM-DD`
- Branch/commit: `<sha>`

## Required Gates

- [ ] `npm run local:verify` passes on a clean checkout
- [ ] `npm run release:evidence` passes and outputs:
  - `docs/eval/latest/release-evidence.json`
  - `docs/eval/latest/release-evidence.md`
- [ ] `npm run changelog:evidence:check` passes
- [ ] Docs frontmatter findings remain `0` (`node scripts/docs/check-frontmatter.mjs --json`)

## Evidence Links (fill in)

- Adoption snapshot used for gating: `docs/eval/adoption/adoption-snapshot.v1.json`
- Latest adoption check output: `docs/eval/latest/adoption-check.json`
- Retrieval reports:
  - `docs/eval/latest/retrieval-report.json`
  - `docs/eval/latest/retrieval-report.solo.json`
  - `docs/eval/latest/retrieval-report.productivity.json`
  - `docs/eval/latest/retrieval-report.failure.json`
- Retrieval scorecards:
  - `docs/eval/latest/retrieval-scorecard.core.json`
  - `docs/eval/latest/retrieval-scorecard.solo.json`
  - `docs/eval/latest/retrieval-scorecard.productivity.json`
  - `docs/eval/latest/retrieval-scorecard.failure.json`
- Stability baseline/trend:
  - `docs/eval/latest/stability-baseline.json`
  - nightly artifacts (workflow: `.github/workflows/nightly-stability.yml`)
- Pack verification: `npm run pack:verify` output in CI logs

## Branch Protection (recommended)

- [ ] Required checks include: format, lint, build, invariant check, tests, docs verify (Ubuntu Node 22), adoption gate, retrieval gate, pack verify.
- [ ] At least one maintainer approval.

