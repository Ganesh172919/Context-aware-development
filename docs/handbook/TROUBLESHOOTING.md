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

Use this file when something fails during setup, retrieval, local-agent execution, or local cloud startup.
Start with the narrow symptom that matches your failure mode rather than guessing.

## Fast Diagnostic Sequence

When the failure is unclear, run this baseline sequence first:

```powershell
node dist/cli.js doctor --json
npm run build
node dist/cli.js check
npm test
npm run docs:check
```

That separates environment problems, repository-state problems, code problems, and docs problems quickly.

## 1. `doctor` Reports A Node Failure

### Symptom

- `node dist/cli.js doctor --json` reports the Node check as `fail`

### Likely cause

- Node is below the required baseline

### Fix

```powershell
node --version
```

Install Node 20 or newer, then reinstall and rebuild:

```powershell
npm ci
npm run build
```

## 2. `cad` Or `dist/cli.js` Cannot Be Found

### Symptom

- `cad` is not on PATH
- `node dist/cli.js ...` fails because `dist/cli.js` does not exist

### Fix

- run the repository-local entrypoint if you are working from source:

```powershell
node dist/cli.js --help
```

- if `dist/cli.js` is missing, build first:

```powershell
npm run build
```

- if you need `cad` globally, install the packed or published package:

```powershell
npm pack
npm i -g context-aware-development
```

## 3. Commands Are Running Against The Wrong Project Root

### Symptom

- ContextOS appears to load the wrong repository
- store paths do not line up with the repo you expected

### Likely cause

- project-root discovery found a different `.cad/project.json`
- `CAD_PROJECT_ROOT` is set in the shell

### Fix

1. inspect `.cad/project.json`
2. check whether `CAD_PROJECT_ROOT` is set
3. force the root explicitly:

```powershell
node dist/cli.js --project-root C:\path\to\repo check
```

## 4. Provider-Backed Local-Agent Runs Fail Early

### Symptom

- `cad agent local run` fails before a meaningful run starts
- provider authentication or model resolution errors appear

### Likely cause

- missing or incorrect secrets

### Fix

1. copy the secrets template if you have not already:

```powershell
Copy-Item .cad\secrets.example.json .cad\secrets.json
```

2. populate the provider keys you actually use
3. rerun in profile mode first:

```powershell
node dist/cli.js agent local profile --requirement "Smoke test provider config" --validation-profile fast --json
```

## 5. Local-Agent Staged Mode Refuses To Start

### Symptom

- the run fails with a message about worktrees or staged mode

### Likely cause

- the repository is not a Git worktree-capable repo

### Fix

You have two choices:

- initialize or fix the Git repository so worktrees are available
- switch to inplace mode if that is acceptable for the task

The code path explicitly checks for:

- `git rev-parse --is-inside-work-tree`
- `git worktree list`

## 6. `cad local up` Fails Or The Web App Never Becomes Healthy

### Symptom

- the local stack does not reach a healthy state
- the web app timeout is hit

### Likely causes

- Docker is not running
- Supabase CLI is unavailable for full mode
- `cloud/apps/web` dependencies are missing
- the generated `.env.local` is incomplete or stale

### Fix sequence

```powershell
node dist/cli.js doctor --json
docker --version
supabase --version
```

If `supabase --version` fails, verify whether `npx supabase --version` works.
If dependencies look suspicious, reinstall and retry.

## 7. Worker Or Runner Exits During Local Stack Startup

### Symptom

- `cad local up` succeeds partially but warns that the worker or runner exited

### Fix

Inspect the logs under `.cad/local/`:

- `.cad/local/cloud-web.log`
- `.cad/local/cloud-worker.log`
- `.cad/local/runner.log`

Then verify:

- the web health endpoint is healthy
- cloud config and runner config were written
- the internal token is shared consistently

## 8. Retrieval Results Look Weak, Generic, Or Too Broad

### Symptom

- `cad ctx package` misses obvious files or returns broad generic context

### Likely causes

- context units are not granular enough
- goals or components are missing or weakly linked
- retrieval strategy/profile is not appropriate for the task
- old feedback or cache state is masking the effect of changes

### Fix path

```powershell
node dist/cli.js ctx package --task "your task here" --budget-tokens 1200 --format summary
npm run ctx:eval:all
```

Then:

- review goals and component metadata
- use diagnostics or explain output where available
- tune profiles if the issue is systemic
- record feedback when the selected context is clearly right or wrong

## 9. Cache Behavior Is Confusing

### Symptom

- caches do not update
- cache clear/warm commands appear ineffective
- runs show unexpected cache reuse

### Likely cause

- `CAD_CACHE_POLICY=read-only`

### Fix

Check the environment and rerun with an explicit policy if needed:

```powershell
$env:CAD_CACHE_POLICY="read-write"
node dist/cli.js ctx package --task "Inspect cache behavior"
```

Remember:

- caches are derived artifacts
- deleting them is safe when you want clean recomputation

## 10. Docs Checks Fail

### Symptom

- `npm run docs:check` fails on frontmatter, links, anchors, or generated sections

### Fix

- verify required frontmatter fields exist
- update links after renames
- do not hand-edit generated regions
- rerun docs generation when the source doc pipeline changed

Typical next command:

```powershell
npm run docs:verify
```

## 11. Tests Fail Only On Windows Or In Constrained Environments

### Symptom

- path, symlink, or process-spawn behavior differs from other environments

### Relevant context

The Vitest configuration intentionally uses:

- threads instead of process forks
- `preserveSymlinks`
- no file parallelism

### Fix

- prefer the repository's configured `npm test`
- rerun after a clean build
- avoid custom runner settings unless you are debugging the test system itself

## 12. VS Code Extension Cannot Find The CLI

### Symptom

- extension commands fail because the CLI path cannot be resolved

### Fix

1. make sure the CLI is built:

```powershell
npm run build
```

2. if needed, configure the extension explicitly:

- set `contextos.cadCommand` in VS Code settings

## 13. Package-Install Smoke Or Global Install Path Fails

### Symptom

- repository-local commands work, but packed/global install behavior fails

### Fix

Use the package verification flow instead of assuming the repository path proves release readiness:

```powershell
npm pack
cad --help
```

If the global binary fails but `node dist/cli.js` works, the problem is usually packaging, not core runtime behavior.

## When To Escalate Beyond This File

- Retrieval-specific quality issue: go to `docs/handbook/TESTING.md` and run eval suites.
- Config confusion: go to `docs/handbook/CONFIGURATION.md`.
- Local stack architecture issue: go to `docs/handbook/ARCHITECTURE.md` and `docs/handbook/DEPLOYMENT.md`.
- Product-surface confusion: go to `docs/handbook/OVERVIEW.md` and `docs/handbook/MODULES.md`.
