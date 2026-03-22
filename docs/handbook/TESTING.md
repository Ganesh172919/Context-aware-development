---
doc_id: DOC-HANDBOOK-TESTING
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
  - docs/handbook/DEVELOPER_GUIDE.md
  - package.json
  - vitest.config.ts
---

# Testing And Quality Gates

## Test Philosophy

ContextOS relies on deterministic local behavior.
The test strategy therefore covers:

- core domain correctness
- CLI behavior
- docs determinism and link integrity
- retrieval quality
- runtime artifact handling
- release verification

## Main Test Runner

Primary command:

```powershell
npm test
```

What it does:

- builds the repository
- runs Vitest over `test/**/*.test.ts`

## Coverage Run

```powershell
npm run test:coverage
```

Coverage configuration highlights from `vitest.config.ts`:

- V8 provider
- thread pool
- line threshold: 70
- function threshold: 70
- statement threshold: 70
- branch threshold: 60

## Important Focused Gates

### Type safety

```powershell
npm run typecheck
```

### Documentation quality

```powershell
npm run docs:check
npm run docs:verify
```

### Retrieval evaluation

```powershell
npm run ctx:eval:all
npm run retrieval:gate:recall
```

### Local full verification

```powershell
npm run local:verify
```

## Test Categories In Practice

### Unit and domain tests

Examples:

- context store
- goal store
- invariant store
- task sessions
- caches
- leases
- tokenization

### CLI integration tests

Examples:

- CLI integration profiles
- metrics CLI integration
- review CLI integration
- support bundle CLI integration

### Docs and determinism tests

Examples:

- docs generation determinism
- docs link integrity
- docs traceability
- CLI reference coverage

### Retrieval and planning tests

Examples:

- retrieval tuning
- retrieval evaluation
- acceptance model
- HTN planner
- graph suggestion connectivity

### Runtime lifecycle tests

Examples:

- run store lifecycle
- local stack state
- recommendation queue
- workspace integrity

## Recommended Verification By Change Type

### Docs-only change

```powershell
npm run docs:check
```

### CLI or SDK change

```powershell
npm run build
npm test
npm run docs:check
```

### Retrieval change

```powershell
npm run build
npm test
npm run ctx:eval:all
```

### Local stack or run-artifact change

```powershell
npm run build
npm test
node dist/cli.js doctor --json
```

## Why Vitest Is Configured This Way

Key config choices:

- `pool: 'threads'`
- `fileParallelism: false`
- `resolve.preserveSymlinks: true`

These settings reduce platform-specific process-spawn and path-resolution issues, especially on Windows and in constrained environments.

## Contributor Best Practices

- run the smallest correct verification set while iterating
- run broader gates before opening or merging changes
- add tests at the same abstraction level as the behavior you changed
- keep docs checks green when behavior changes affect public understanding
