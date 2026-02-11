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
   npm run retrieval:gate:recall
   npm run pack:verify
   ```

   Record package recall metrics for:
   - `core`,
   - `solo-workflows`,
   - `productivity`.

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

## If npm publish fails due to a name conflict

If `context-aware-development` cannot be published because the name is already taken, follow the documented fallback:

1. Rename the package in `package.json` to `contextos-cad`.
2. Update docs that reference the package name (README, deployment/release docs).
3. Re-run `npm run pack:verify` and the CI gates.
4. Release again under the new name.
