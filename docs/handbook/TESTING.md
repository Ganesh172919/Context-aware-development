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

## Testing Philosophy

ContextOS is built around deterministic local behavior and inspectable artifacts.
The test strategy reflects that.
It is not only checking for correctness of pure functions; it is also checking:

- repository and runtime state handling
- CLI behavior and JSON contracts
- retrieval quality and regressions
- docs consistency and determinism
- release readiness across secondary lanes

## Primary Test Commands

| Command | What it covers |
| --- | --- |
| `npm test` | Root build plus Vitest suite. |
| `npm run test:coverage` | Build plus coverage reporting. |
| `npm run typecheck` | TypeScript compile checks without emitting output. |
| `npm run docs:check` | Docs structure, metadata, and quality checks. |
| `npm run docs:verify` | Docs generation plus checks. |
| `npm run ctx:eval:all` | Retrieval evaluation suites. |
| `npm run retrieval:gate:recall` | Retrieval recall gate across suites. |
| `npm run local:verify` | Broader local verification workflow. |
| `npm run release:verify` | Release-oriented verification. |

## Core Test Runner

The root test command is:

```powershell
npm test
```

It performs:

1. root build
2. Vitest execution against `test/**/*.test.ts`

This is the baseline quality gate for almost every code change.

## Coverage Expectations

Coverage command:

```powershell
npm run test:coverage
```

Current thresholds from `vitest.config.ts`:

- lines: 70
- statements: 70
- functions: 70
- branches: 60

Coverage is not the whole quality story, but it is a useful floor for the core modules it includes.

## Why Vitest Is Configured The Way It Is

Important configuration choices:

- `pool: 'threads'`
- `fileParallelism: false`
- `resolve.preserveSymlinks: true`

These settings reduce cross-platform flakiness, especially on Windows and in environments where process spawning or realpath behavior is constrained.

## Test Categories

### 1. Unit and domain tests

These cover local, focused behavior such as:

- store parsing
- retrieval helpers
- cache behavior
- task sessions
- leases
- tokenization
- run-store lifecycle

### 2. CLI integration tests

These verify:

- command family behavior
- CLI output envelopes
- flag handling
- JSON mode expectations

### 3. Retrieval evaluation and tuning checks

These are especially important for retrieval changes.
They verify:

- recall and relevance behavior
- strategy regressions
- profile tuning outcomes
- fixture-based expectations across task families

### 4. Runtime lifecycle tests

These cover:

- run artifact handling
- workspace integrity
- local stack state
- recommendation queues
- cancellation or stale-run behavior

### 5. Docs and determinism checks

These verify:

- docs frontmatter and metadata
- generated docs consistency
- link integrity
- traceability expectations
- CLI reference generation coverage

### 6. Secondary-lane checks

These are needed when you touch those areas:

- cloud web typecheck/tests
- cloud worker typecheck/tests
- website build
- VS Code packaging smoke
- Python labs smoke test

## Retrieval-Specific Quality Gates

Retrieval work should not stop at `npm test`.
Use:

```powershell
npm run ctx:eval:all
npm run retrieval:gate:recall
```

If you change retrieval scoring or package selection, these commands are part of the real acceptance criteria.

## Docs Quality Gates

Docs matter because the repository ships generated and governed documentation.
Use:

```powershell
npm run docs:check
npm run docs:verify
```

Run `docs:check` while iterating on handbook or reference changes.
Run `docs:verify` when the change touches generated docs, docs tooling, or release-sensitive docs content.

## Verification Matrix By Change Type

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

### Runtime, run-store, or local-agent change

```powershell
npm run build
npm test
node dist/cli.js doctor --json
```

### Local stack or cloud change

```powershell
npm run build
npm test
npm run cloud:web:typecheck
npm run cloud:web:test
npm run cloud:worker:typecheck
npm run cloud:worker:test
```

### Release-sensitive or cross-cutting change

```powershell
npm run release:verify
```

## CI And Release Expectations

The repository release bar goes beyond the root test suite.
Depending on the change, maintainers may expect:

- build
- test
- coverage
- docs generation and checks
- package verification
- VS Code package smoke
- website build
- cloud web and worker checks
- dependency and license checks
- Python labs smoke

The point is not to make every change run every command locally.
The point is to know which gate defends which failure mode.

## Writing New Tests

Use these rules:

- put tests as close as possible to the level of behavior you changed
- prefer deterministic fixtures over dynamic state
- verify artifact shapes when a workflow writes files
- prefer explicit assertions over snapshot sprawl
- add JSON-mode checks for automation-facing CLI behavior

## Contributor Best Practices

- Run the smallest correct verification set while iterating.
- Run the broader gate before declaring a change done.
- If behavior changes publicly, update docs and tests together.
- If a test is flaky, fix the root cause instead of weakening the assertion without evidence.

## Minimum Done-Bar For Most Changes

For a typical code change, the minimum acceptable verification bar is:

```powershell
npm run build
npm test
```

Then add the area-specific checks that match the modules you changed.
