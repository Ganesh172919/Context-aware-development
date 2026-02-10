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
- `npm run ctx:eval`
- `npm run retrieval:regression`
- `npm run ctx:eval:solo`
- `npm run retrieval:regression:solo`
- `npm run pack:verify` (runs `npm pack`, verifies tarball contents, installs the tarball, and smoke-tests `cad`)

## Recommended local pre-PR checklist

Single command:

```powershell
npm run local:verify
```

Equivalent expanded sequence:

```powershell
npm ci
npm run format:check
npm run lint
npm run build
node dist/cli.js check
npm test
npm run vscode:build
```

Optional but recommended (coverage thresholds are enforced in CI on Linux):

```powershell
npm run test:coverage
npm run ctx:eval
npm run retrieval:regression
npm run ctx:eval:solo
npm run retrieval:regression:solo
```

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
- publishes the npm package using `NPM_TOKEN`,
- creates a GitHub Release with generated notes.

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

Current CI integration runs advisory docs checks to surface regressions early while avoiding immediate merge breaks.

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
