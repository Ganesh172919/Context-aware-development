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
npm run ctx:eval
npm run ctx:eval:solo
npm run ctx:eval:productivity
npm run ctx:eval:profile
npm run ctx:tune
```

## Compare Against Baselines

```powershell
npm run eval:compare
npm run retrieval:regression:solo
npm run retrieval:regression:productivity
```

## Determinism Notes

- Baseline comparisons are threshold-based (`--max-drop 0.03`).
- Reports should be generated on the same commit for apples-to-apples comparisons.
- Keep suite YAML and baseline JSON under version control.

## CI Integration

CI and release workflows run core, solo, and productivity evaluations and regression checks on Ubuntu Node 22.

See:

- `.github/workflows/ci.yml`
- `.github/workflows/release.yml`
