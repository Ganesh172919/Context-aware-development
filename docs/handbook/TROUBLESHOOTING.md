---
doc_id: DOC-HANDBOOK-TROUBLESHOOTING
owner: ContextOS Maintainers
audience:
  - engineer
  - contributor
  - maintainer
status: active
last_verified: 2026-03-22
review_cycle_days: 30
source_of_truth: narrative
depends_on:
  - docs/handbook/INSTALLATION.md
  - docs/handbook/CONFIGURATION.md
  - src/runtime/doctor.ts
  - src/local/localStack.ts
---

# Troubleshooting Guide

## 1. `doctor` reports a Node.js failure

Symptom:

- `node dist/cli.js doctor --json` shows Node as failed

Cause:

- Node version is below the required baseline

Fix:

```powershell
node --version
```

Install Node 20 or newer, then rebuild:

```powershell
npm ci
npm run build
```

## 2. `cad` or `node dist/cli.js` cannot be found

Symptom:

- shell cannot resolve the CLI

Fix:

- use `node dist/cli.js ...` if you are working from the repo
- run `npm run build` if `dist/cli.js` does not exist yet
- install the package globally if you want the `cad` binary on your PATH

## 3. Project-root discovery behaves unexpectedly

Symptom:

- commands run against the wrong repository root

Fix:

- inspect `.cad/project.json`
- use `--project-root <path>` explicitly
- or set `CAD_PROJECT_ROOT`

## 4. Local stack startup fails

Symptom:

- `cad local up` fails or the web app never becomes healthy

Likely causes:

- Docker is not running
- Supabase CLI is unavailable
- cloud web dependencies are missing

Fix sequence:

```powershell
node dist/cli.js doctor --json
docker --version
supabase --version
```

If needed, let `npx supabase` resolve the CLI or install dependencies in `cloud/apps/web`.

## 5. The worker or runner exits during startup

Symptom:

- local stack starts, but warnings mention worker or runner exit

Fix:

- inspect logs under `.cad/local/`
- verify the web service is healthy
- verify runner/cloud configuration was written correctly

Useful files:

- `.cad/local/cloud-web.log`
- `.cad/local/cloud-worker.log`
- `.cad/local/runner.log`

## 6. Retrieval results look weak or too broad

Symptom:

- `cad ctx package` returns generic context or misses obvious relevant units

Fix path:

- enable diagnostics and explain-style output where possible
- review active goals and component metadata
- run retrieval eval suites
- check context quality and feedback history

Useful commands:

```powershell
npm run ctx:eval:all
node dist/cli.js ctx package --task "your task" --format summary
```

## 7. Cache behavior is confusing

Symptom:

- caches are not updating or are unexpectedly reused

Common cause:

- `CAD_CACHE_POLICY=read-only`

Fix:

- inspect the effective cache policy
- unset or change the variable if you intend to warm or clear caches

## 8. Docs checks fail

Symptom:

- `npm run docs:check` reports link, anchor, or frontmatter issues

Fix:

- verify all new docs have required frontmatter
- update links after renames or moved files
- avoid editing generated sections manually

## 9. Tests fail only on Windows or constrained environments

Symptom:

- path or spawn-related failures in tests

Relevant context:

- the Vitest config uses threads and preserves symlinks to reduce Windows-specific issues

Fix:

- use the configured `npm test` path instead of a custom runner setup
- rerun after a clean build

## 10. VS Code extension cannot find the CLI

Symptom:

- extension commands fail because `cad` cannot be resolved

Fix:

- rebuild the CLI with `npm run build`
- set `contextos.cadCommand` in VS Code settings

## Fast Diagnostic Sequence

When in doubt, run this sequence:

```powershell
node dist/cli.js doctor --json
npm run build
node dist/cli.js check
npm test
npm run docs:check
```
