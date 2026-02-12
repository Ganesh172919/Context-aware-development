---
doc_id: DOC-RELEASE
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

# Release Guide (Maintainers)

This repository ships as a single npm package that contains:

- the `cad` CLI binary, and
- the `cad-sdk` library surface (package root exports).

Release automation is tag-driven via GitHub Actions.

## Prerequisites

- Maintainer access to push tags to the canonical GitHub repo.
- GitHub Actions enabled.
- A valid npm token stored as a GitHub Actions secret:
  - `NPM_TOKEN` (token must have permission to publish `context-aware-development`)

## What gets published

- Package name: `context-aware-development`
- Binary: `cad`
- Artifacts included in the npm tarball:
  - `dist/**` (compiled JS + `.d.ts`)
  - `schemas/**`
  - `README.md`
  - `LICENSE`

Packaging is verified in CI by `npm run pack:verify` (implemented by `scripts/verify-pack.mjs`).

## Current Candidate Snapshot (v0.6 Daily-Use Readiness)

Evidence is produced with:

```powershell
npm run release:evidence
```

Primary targets:

- Adoption:
  - iterations total >= `8`
  - retrieval feedback events >= `40`
  - task sessions >= `20`
  - task completion rate >= `0.70`
- Retrieval quality:
  - per-suite max drop <= `0.03`
  - package recall floors >= `0.80`
- Reliability:
  - `npm run local:verify` passes on clean checkout
  - docs frontmatter findings = `0`

## Release steps

1. **Ensure `main` is green**

   Confirm CI is passing on the commit you plan to release.

2. **Update `CHANGELOG.md`**

   Add an entry for the new version and date.
   For behavior-changing minor releases, include:
   - a migration notes section,
   - compatibility fallback instructions,
   - release evidence metrics from retrieval gates.

3. **Bump the version**

   Update the version in `package.json` (choose one approach):
   - Manual edit (recommended for explicit control), or
   - `npm version patch|minor|major` (creates a git commit + tag; use only if you want that behavior)

4. **Run the full gate locally (required for release candidates)**

   ```powershell
   npm run local:verify
   npm run evidence:refresh -- --include-changelog-check
   cad ops evidence verify --manifest docs/eval/latest/evidence-manifest.json
   ```

   `evidence:refresh` orchestrates the evidence pipeline and writes:
   - `docs/eval/latest/evidence-manifest.json`
   - `docs/eval/latest/check-summary.json`
   - `docs/eval/latest/docs-frontmatter.json`
   - retrieval reports + scorecards in `docs/eval/latest/`
   - baseline dashboard + release evidence bundles

   `release:evidence` (invoked by the refresh pipeline) writes:
   - `docs/eval/latest/release-evidence.json`
   - `docs/eval/latest/release-evidence.md`

   Operational checklist:
   - `docs/ops/maintainer-evidence-checklist.md`

   This bundle includes:
   - adoption snapshot checks,
   - retrieval suite metrics and regression gates,
   - docs frontmatter findings,
   - pack verification status.

5. **Commit and push**

   Push the version + changelog changes to GitHub.

6. **Tag the release**

   Create and push a SemVer tag:

   ```powershell
   git tag vX.Y.Z
   git push origin vX.Y.Z
   ```

7. **Watch GitHub Actions**

   The workflow `.github/workflows/release.yml` will:
   - run format/lint/build/check/tests/coverage,
   - run the pack verification smoke tests,
   - publish to npm using `NPM_TOKEN`,
   - create a GitHub Release with generated notes.

8. **Add curated migration section to GitHub Release**

   Copy the migration/evidence bullets from `CHANGELOG.md` into the GitHub Release description so generated notes include explicit operator guidance.

## Changelog Evidence Template (Required)

For each release candidate section in `CHANGELOG.md`, include this block exactly once:

```text
- adoption.iterations_total: <value>
- adoption.feedback_events: <value>
- adoption.task_sessions_total: <value>
- adoption.task_completion_rate: <value>
- retrieval.core.package_recall_at_k: <value>
- retrieval.solo.package_recall_at_k: <value>
- retrieval.productivity.package_recall_at_k: <value>
- retrieval.failure_modes.package_recall_at_k: <value>
- docs.frontmatter_findings: <value>
- pack.verify: <pass|fail>
```

Validation command:

```powershell
npm run changelog:evidence:check
```

## If npm publish fails due to a name conflict

If `context-aware-development` cannot be published because the name is already taken, follow the documented fallback:

1. Rename the package in `package.json` to `contextos-cad`.
2. Update docs that reference the package name (README, deployment/release docs).
3. Re-run `npm run pack:verify` and the CI gates.
4. Release again under the new name.

---

## Learning Notes (Added)

### Release rehearsal (recommended)

Before a “real” publish, do a rehearsal locally:

```powershell
npm run local:verify
npm pack
node scripts/verify-pack.mjs
```

Then install the packed tarball in a clean folder and run:

```powershell
cad --help
cad check
```

This catches packaging mistakes early (missing files, stale dist output, missing types).

### Common release pitfalls

- bumping the version but forgetting to update `CHANGELOG.md`,
- publishing without refreshed generated docs blocks (drift check failures later),
- changing default retrieval behavior without updating baselines/migration notes.

### Evidence blocks are “machine-checkable”

Treat the changelog evidence block as a contract:

- keys are stable,
- values should come from artifacts produced by the documented commands,
- and the check script should remain strict so “release confidence” is reproducible.
