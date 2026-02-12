---
doc_id: DOC-DEPLOYMENT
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

# Deployment & Release Strategy (ContextOS)

This document describes the **current** deployment/release surfaces of this repository and the workflow used to ship
production builds.

## Deployment surfaces in this repo

1. **CLI (`cad`)**
   - published binary: `cad` (from the npm package `context-aware-development`)
   - built output: `dist/cli.js` (TypeScript build artifact)
2. **SDK (`cad-sdk`)**
   - library entrypoint: `import { … } from 'context-aware-development'`
   - built output: `dist/cad-sdk/index.js` + `dist/cad-sdk/index.d.ts`
3. **VS Code extension scaffold**
   - built output: `context-ide/vscode/out/extension.js`

## npm package (CLI + SDK)

This repo is publish-ready as a single npm package:

- name: `context-aware-development`
- binary: `cad`
- license: MIT (`LICENSE`)

Install and run:

```powershell
npm i -g context-aware-development
cad --help
cad check
```

Packaging correctness is continuously checked in CI via `npm run pack:verify`:

- verifies `npm pack` contains `dist/**`, `schemas/**`, `README.md`, and `LICENSE`,
- installs the tarball into a temp project and smoke-tests `cad --help`,
- compiles a minimal TypeScript import that uses the SDK entrypoint.

## Release automation (GitHub Actions)

Tag-based releases are implemented in `.github/workflows/release.yml`.

Trigger:

- push a tag matching `v*.*.*` (SemVer)

Workflow:

- run format/lint/build/check/tests/coverage,
- publish to npm (requires `NPM_TOKEN` secret),
- create a GitHub Release (generated notes).

See `docs/RELEASE.md` for the exact maintainer procedure.

## Strategy B: VS Code Marketplace extension

The VS Code extension under `context-ide/vscode/` is intentionally a **scaffold** and is not currently published from CI.

If you want to publish it:

- Add packaging tooling (e.g., `@vscode/vsce`) and Marketplace credentials.
- Decide whether the extension depends on a globally installed `cad`, a workspace-local `cad`, or bundles a CLI.
- Add a separate CI/CD pipeline and versioning policy (extensions are typically versioned independently of npm packages).

## Strategy C: internal tool (no public distribution)

If you want to keep the repo private:

- keep `private: true`,
- use `npm link` or a mono-repo integration,
- distribute via internal artifact storage,
- still keep `cad check` and schema validation gates to maintain reliability.

## Operational readiness checklist

Before calling the project “product-grade”, prioritize:

- license clarity,
- stable versioning policy,
- CI coverage and linting,
- migration policy for schema/registry format changes,
- performance baselines,
- security reporting process.

See `docs/QUALITY_REVIEW.md` and `docs/ROADMAP.md`.

---

## Learning Notes (Added)

### Validating “what users will actually run”

Because the published package exposes `cad` via `dist/cli.js`, itâ€™s useful to test the artifact surface, not only the repo checkout.

Practical approach:

1. Run `npm pack` (or use a committed `.tgz` artifact).
2. Install the tarball into a clean temp project.
3. Run `cad --help` and `cad check` against a fresh bootstrap repo.

This catches issues like:

- missing files in the `files` allowlist,
- missing type declarations,
- CLI runtime dependencies that were only present in dev.

### Extension distribution decision (scaffold -> product)

If/when the extension is published, one of the highest-impact product decisions is:

> Does the extension bundle a CLI, or require the user to install it?

Bundling improves “it just works” but introduces:

- larger downloads,
- more complex cross-platform packaging,
- and the need to keep extension+CLI versions aligned.
