---
doc_id: DOC-EVAL-README
owner: ContextOS Maintainers
audience:
  - researcher
  - engineer
status: active
last_verified: 2026-02-10
review_cycle_days: 30
source_of_truth: narrative
depends_on:
  - docs/eval/suites/retrieval-core.yml
  - docs/eval/suites/retrieval-solo-workflows.yml
  - docs/eval/suites/retrieval-productivity.yml
  - docs/eval/suites/retrieval-failure-modes.yml
  - scripts/check-retrieval-regression.mjs
---

# Retrieval Evaluation Artifacts

This folder contains deterministic retrieval evaluation inputs, baselines, and generated reports.

## Layout

- `suites/retrieval-core.yml`: canonical benchmark suite.
- `suites/retrieval-solo-workflows.yml`: solo AI coder workflow suite.
- `suites/retrieval-productivity.yml`: productivity-oriented workflow suite.
- `suites/retrieval-failure-modes.yml`: failure-mode hardening suite (ambiguous, stale-context, cross-component intent).
- `baselines/retrieval-baseline.json`: committed baseline for core regression checks.
- `baselines/retrieval-solo-baseline.json`: committed baseline for solo-suite checks.
- `baselines/retrieval-productivity-baseline.json`: committed baseline for productivity-suite checks.
- `baselines/retrieval-failure-baseline.json`: committed baseline for failure-mode checks.
- `profiles/retrieval-profiles.yml`: evaluation/tuning profile candidates.
- `adoption/adoption-snapshot.v1.json`: versioned anonymized real-usage adoption snapshot used by CI/release.
- `latest/`: generated local reports (git-ignored).
  - includes `latest/stability-baseline.json` from `npm run test:stability`.

## Generate Reports

```powershell
npm run build
npm run ctx:eval:all
npm run ctx:eval:failure
npm run ctx:eval:profile
npm run ctx:tune
npm run ctx:tune:all
```

## Compare Against Baselines

```powershell
npm run eval:compare
npm run retrieval:regression:solo
npm run retrieval:regression:productivity
npm run retrieval:regression:failure
npm run retrieval:gate:recall
npm run adoption:snapshot
npm run adoption:check
```

## Adaptive-v2 Reproducible Eval (Fixture-Based)

```powershell
node dist/cli.js ctx eval --suite docs/eval/suites/retrieval-core.yml --mode package --top-k 10 --package-profile adaptive-v2-eval --profile-file docs/eval/profiles/retrieval-profiles.yml --feedback-file docs/eval/fixtures/feedback/events.sample.jsonl --feedback-min-events 1 --acceptance-weight 125 --json
```

The output includes `package_run` metadata with requested/effective strategy and whether the feedback model was applied.

## Baseline Dashboard (Local Verify Speed + Health)

```powershell
npm run baseline:local-verify
npm run baseline:dashboard
```

## Determinism Notes

- Baseline comparisons are threshold-based (`--max-drop 0.03`).
- Package-mode release gates additionally enforce per-suite minimum recall (`--min-package-recall 0.8`).
- Tag-level regression checks are enabled for suites with tags (`--enforce-tag-macro`).
- Reports should be generated on the same commit for apples-to-apples comparisons.
- Keep suite YAML and baseline JSON under version control.

## CI Integration

CI and release workflows run all suites plus per-suite package recall gates on Ubuntu Node 22.

See:

- `.github/workflows/ci.yml`
- `.github/workflows/release.yml`

## Feedback Collection Cadence (Long Sessions)

For long coding blocks, capture retrieval feedback on a fixed cadence so tuning stays deterministic and comparable:

1. Start of block: run `cad ctx package ... --diagnostics` and record baseline eval outputs.
2. Mid-block checkpoint: add at least one `cad ctx feedback add` event for accepted/rejected IDs.
3. End of block: add a final feedback event, then run `npm run ctx:tune:all` and archive outputs under `docs/eval/latest/`.

---

## Learning Notes (Added)

### How to interpret eval results (practical)

The retrieval eval harness produces multiple metrics; when youâ€™re making a change, it often helps to:

- look at **recall@k** first (did we stop missing expected units?),
- then inspect the **hardest cases** list (what patterns still fail?),
- then check tag-level macro metrics (does a change help one domain but hurt another?).

### Suite design tips (to avoid misleading improvements)

- Include a mix of “easy” and “hard” cases so you donâ€™t overfit to a narrow pattern.
- Keep the expected IDs honest: if a case expects a unit that has been deprecated or superseded, update the case and record why.
- Prefer suites that model real tasks (feature work, bugfix, refactor) rather than synthetic keywords.

### Feedback events: why cadence matters

Feedback-aware tuning is only as good as the feedback stream:

- sparse feedback makes tuning noisy,
- inconsistent “accepted/rejected” semantics make results hard to compare,
- recording feedback with stable task descriptions helps future analysis.
