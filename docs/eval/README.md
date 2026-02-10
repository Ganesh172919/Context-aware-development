# Retrieval Evaluation Artifacts

This folder contains deterministic retrieval evaluation inputs and outputs.

## Layout

- `suites/retrieval-core.yml`: canonical benchmark suite for `cad ctx eval`.
- `baselines/retrieval-baseline.json`: committed baseline report used by CI regression checks.
- `latest/`: generated local reports (ignored by git).

## Generate a fresh report

```powershell
npm run build
node dist/cli.js ctx eval --suite docs/eval/suites/retrieval-core.yml --mode both --top-k 10 --json --out docs/eval/latest/retrieval-report.json
```

## Compare against baseline

```powershell
node scripts/check-retrieval-regression.mjs --baseline docs/eval/baselines/retrieval-baseline.json --report docs/eval/latest/retrieval-report.json --max-drop 0.03
```
