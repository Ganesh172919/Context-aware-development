---
doc_id: DOC-OPS-EVIDENCE-CHECKLIST
owner: ContextOS Maintainers
audience:
  - maintainer
  - engineer
status: active
last_verified: 2026-02-11
review_cycle_days: 30
source_of_truth: narrative
depends_on:
  - docs/RELEASE.md
  - docs/CI_CD.md
---

# Maintainer Evidence Checklist (One-Page)

Use this checklist for release-candidate and CI evidence coherence.

## Canonical Refresh + Verify

- [ ] Run canonical evidence refresh:
  - `npm run evidence:refresh`
- [ ] Optional scale smoke (1k) included in refresh flow:
  - `npm run evidence:refresh -- --include-scale`
- [ ] Verify manifest coherence and referenced artifacts:
  - `cad ops evidence verify --manifest docs/eval/latest/evidence-manifest.json`
- [ ] Optional quick local plumbing run:
  - `npm run evidence:refresh -- --quick`

## Gate Map (Command -> Artifact Paths)

| Gate | Command | Primary Artifact(s) |
| --- | --- | --- |
| Invariant/registry integrity | `node dist/cli.js check --json` | `docs/eval/latest/check-summary.json` |
| Docs generation + checks | `npm run docs:verify` | generated docs under `docs/`, docs checks in CI logs |
| Retrieval suite evals | `node scripts/run-retrieval-evals.mjs --mode both --top-k 10` | `docs/eval/latest/retrieval-report.json`, `docs/eval/latest/retrieval-report.solo.json`, `docs/eval/latest/retrieval-report.productivity.json`, `docs/eval/latest/retrieval-report.failure.json` |
| Retrieval regression gates | `npm run retrieval:gate:recall` | `docs/eval/latest/retrieval-scorecard.core.json`, `docs/eval/latest/retrieval-scorecard.solo.json`, `docs/eval/latest/retrieval-scorecard.productivity.json`, `docs/eval/latest/retrieval-scorecard.failure.json` |
| Perf benchmark gate | `node dist/cli.js perf bench --iterations 15 --warmup 5 --assert-p95 300 --json --out docs/eval/latest/perf-bench.json` | `docs/eval/latest/perf-bench.json` |
| Scale bench smoke (optional) | `npm run perf:scale:smoke` | `docs/eval/latest/scale-bench.smoke.json` |
| Adoption snapshot | `npm run adoption:snapshot` | `docs/eval/latest/adoption-snapshot.v1.json` |
| Baseline dashboard | `npm run baseline:dashboard` | `docs/eval/latest/baseline-dashboard.json`, `docs/eval/latest/baseline-dashboard.md` |
| Release evidence bundle | `node scripts/release-evidence.mjs --top-k 10` | `docs/eval/latest/release-evidence.json`, `docs/eval/latest/release-evidence.md` |
| Changelog evidence template (optional in refresh flow) | `npm run changelog:evidence:check` | pass/fail in command output |
| Evidence coherence manifest | `npm run evidence:refresh` | `docs/eval/latest/evidence-manifest.json` |
| Manifest verifier | `cad ops evidence verify --manifest docs/eval/latest/evidence-manifest.json` | pass/fail + per-artifact checks |

## Policy

- Do not treat release evidence as valid unless manifest verification passes.
- If any artifact is missing or stale, rerun `npm run evidence:refresh` and verify again.
