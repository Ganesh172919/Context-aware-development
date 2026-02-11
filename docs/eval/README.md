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
  - scripts/check-retrieval-regression.mjs
---

# Retrieval Evaluation Artifacts

This folder contains deterministic retrieval evaluation inputs, baselines, and generated reports.

## Layout

- `suites/retrieval-core.yml`: canonical benchmark suite.
- `suites/retrieval-solo-workflows.yml`: solo AI coder workflow suite.
- `suites/retrieval-productivity.yml`: productivity-oriented workflow suite.
- `baselines/retrieval-baseline.json`: committed baseline for core regression checks.
- `baselines/retrieval-solo-baseline.json`: committed baseline for solo-suite checks.
- `baselines/retrieval-productivity-baseline.json`: committed baseline for productivity-suite checks.
- `profiles/retrieval-profiles.yml`: evaluation/tuning profile candidates.
- `latest/`: generated local reports (git-ignored).
  - includes `latest/stability-baseline.json` from `npm run test:stability`.

## Generate Reports

```powershell
npm run build
npm run ctx:eval:all
npm run ctx:eval:profile
npm run ctx:tune
npm run ctx:tune:all
```

## Compare Against Baselines

```powershell
npm run eval:compare
npm run retrieval:regression:solo
npm run retrieval:regression:productivity
npm run retrieval:gate:recall
```

## Determinism Notes

- Baseline comparisons are threshold-based (`--max-drop 0.03`).
- Package-mode release gates additionally enforce per-suite minimum recall (`--min-package-recall 0.8`).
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
