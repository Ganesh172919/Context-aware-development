---
doc_id: DOC-CI-CD
owner: ContextOS Maintainers
audience:
  - engineer
  - maintainer
status: active
last_verified: 2026-02-11
review_cycle_days: 30
source_of_truth: narrative
depends_on: []
---

# CI / CD Guide (ContextOS)

This repository treats **context as code**: the file-backed stores (context units, registries, iterations) are
versioned artifacts with strict validation and deterministic checks.

This doc describes what the GitHub Actions workflows enforce and how to run the same gates locally.

## CI workflow

Location: `.github/workflows/ci.yml`

Matrix:

- OS: `ubuntu-latest`, `windows-latest`, `macos-latest`
- Node: `20`, `22`

Core steps (every job):

1. `npm ci`
2. `npm run format:check`
3. `npm run lint`
4. `npm run build` (TypeScript -> `dist/`)
5. `node dist/cli.js check` (schemas + invariants + index drift)
6. `npm test` (vitest)
7. `npm run vscode:build` (VS Code extension compile)

Extra steps (Ubuntu + Node 22 only):

- `npm run test:coverage`
- `npm run docs:verify` (Sprint-B blocking docs validation)
- `npm run adoption:check` (snapshot-backed gate)
- `npm run ctx:eval:all`
- `npm run retrieval:gate:recall` (enforces package recall floor per suite)
- `npm run ctx:tune:all`
- `npm run pack:verify` (runs `npm pack`, verifies tarball contents, installs the tarball, and smoke-tests `cad`)
- Uploads `docs/eval/latest/*.json` as the `ci-evidence` artifact and writes a PR step summary (Ubuntu Node 22).

## Recommended local pre-PR checklist

Single command:

```powershell
npm run local:verify
npm run evidence:refresh -- --include-changelog-check
cad ops evidence verify --manifest docs/eval/latest/evidence-manifest.json
```

Optional (adds a 1k synthetic scale smoke artifact to the evidence refresh):

```powershell
npm run evidence:refresh -- --include-scale
```

Optional (adds context budget-curve research artifact):

```powershell
npm run evidence:refresh -- --include-budget-curve
```

`evidence:refresh` is the canonical maintainer workflow for coherent release artifacts. It writes:

- `docs/eval/latest/evidence-manifest.json` (git/environment + command + artifact manifest)
- `docs/eval/latest/docs-frontmatter.json` (explicit docs-frontmatter findings artifact)
- `docs/eval/latest/goal-doctor.json` (goal↔context drift diagnostics artifact)
- `docs/eval/latest/baseline-dashboard.json` and `docs/eval/latest/baseline-dashboard.md` (aggregated dashboard)
- `docs/eval/latest/release-evidence.json` and `docs/eval/latest/release-evidence.md`

Equivalent expanded sequence:

```powershell
npm ci
npm run format:check
npm run lint
npm run build
npm run adoption:check
node dist/cli.js check
npm test
npm run vscode:build
```

Optional but recommended (coverage thresholds are enforced in CI on Linux):

```powershell
npm run test:coverage
npm run ctx:eval:all
npm run retrieval:gate:recall
npm run ctx:tune:all
```

Nightly stability trend gate:

```powershell
npm run test:stability
```

Nightly scale envelope workflow:

- `.github/workflows/nightly-scale.yml`
- Runs `scripts/ops/scale-bench.mjs` (synthetic stores) and checks regression against `docs/eval/baselines/scale-bench-baseline.json` via `scripts/ops/check-scale-regression.mjs`.

Note on restricted environments:

- Vitest/Vite uses `esbuild` under the hood and may require subprocess spawning.
- If your local environment blocks spawning subprocesses, run `npm run build` + `node dist/cli.js check` locally and rely
  on CI for the full test suite.

## Release workflow

Location: `.github/workflows/release.yml`

Trigger:

- tag pushes matching `v*.*.*` (SemVer)

What it does:

- runs the same correctness gates as CI (on Ubuntu),
- runs Sprint-B docs verification and adoption signal gate,
- publishes the npm package using `NPM_TOKEN`,
- creates a GitHub Release with generated notes.

Nightly trend workflow:

- `.github/workflows/nightly-stability.yml`
- runs repeated stability windows and fails on trend regressions against `docs/eval/baselines/stability-baseline.json`.

Release instructions:

- `docs/RELEASE.md`

## Dependency automation

Dependabot configuration:

- `.github/dependabot.yml` (weekly npm updates)

## Documentation Verification Gates

Docs checks are phase-based to support staged rollout:

- sprint-a: advisory (`npm run docs:check`)
- sprint-b: mixed blocking (`npm run docs:verify`)
- sprint-c: full blocking (configured by `scripts/docs/check-all.mjs`)

Current CI integration runs Sprint-B docs verification as blocking on Ubuntu Node 22.

## Recommended Docs Workflow (Local)

```powershell
npm run docs:generate
npm run docs:check
npm run docs:report
```

For pre-release stricter validation:

```powershell
npm run docs:verify
```

---

## Learning Notes (Added)

### What “blocking” should mean in practice

ContextOS aims to make key correctness properties mechanical. A blocking CI gate should generally correspond to:

- “stored data is valid and parseable” (schemas + format-sensitive parsing),
- “generated artifacts are in sync” (indexes, hybrid docs blocks),
- “retrieval quality did not regress beyond thresholds” (eval + regression scripts),
- “the repo remains reproducible offline” (no network dependencies for core workflows).

### Debugging CI failures (fast map)

- `cad check` failures: run `node dist/cli.js check` locally; the failing sub-check prints a targeted remediation step.
- docs gate failures: run `npm run docs:check` or `npm run docs:verify` and inspect which phase failed.
- retrieval regression failures: compare the newly generated report JSON against the committed baseline and inspect the hardest cases list.

### Adding a new gate (recommended approach)

If you want to introduce a new CI check:

1. Start as advisory (sprint-a) and collect “false positives”.
2. Add a clear remediation message (what command fixes it).
3. Promote to blocking only when it is stable and low-noise.
