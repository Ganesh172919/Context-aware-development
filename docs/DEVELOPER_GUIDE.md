---
doc_id: DOC-DEVELOPER-GUIDE
owner: ContextOS Maintainers
audience:
  - engineer
  - contributor
  - maintainer
status: active
last_verified: 2026-03-01
review_cycle_days: 30
source_of_truth: narrative
depends_on:
  - docs/CLI_REFERENCE.md
  - docs/API_REFERENCE.md
  - docs/CI_CD.md
---

# Developer Guide (ContextOS)

This guide is for engineers working on the `cad` CLI, stores, SDK, docs tooling, and VS Code extension wrapper.

## Prerequisites

- Node.js (CI matrix: Node 20 and Node 22)
- npm

## Install and Build

```powershell
npm ci
npm run build
```

## Run CLI (dev vs build)

### Dev (tsx)

```powershell
npx tsx src/cli.ts --help
npx tsx src/cli.ts ctx package --task "Add invariant check" --format summary
```

### Built (`dist`)

```powershell
node dist/cli.js --help
node dist/cli.js check
```

## Review-first local agent runs

Local agent runs write artifacts under `.cad/runs/<runId>/`:

- `run.json`
- `evidence.json`
- `patch.diff`

Default behavior is **review-first** (staged workspace, no root mutation). Applying changes to the project root
requires an explicit apply step.

```powershell
# staged by default; produces artifacts; does not apply patch to root
node dist/cli.js agent local run --requirement "Refactor X without breaking Y"

# review artifacts
node dist/cli.js agent local diff --id <runId>
node dist/cli.js agent local artifact --id <runId> --kind evidence.json

# apply (prompts unless --yes)
node dist/cli.js agent local apply --id <runId>
```

Deterministic smoke suite (mock provider):

```powershell
node dist/cli.js agent local eval --suite docs/eval/suites/agent-local-smoke.yml --json
```

## Test and Verification

```powershell
npm test
npm run test:coverage
npm run docs:generate
npm run docs:check
npm run adoption:check
```

Full local gate:

```powershell
npm run local:verify
```

Adoption signal gate only:

```powershell
npm run adoption:check
```

## Retrieval Improvement Cadence (Long Sessions)

For long Codex-heavy sessions (8-9 hour blocks), use a repeatable retrieval loop:

1. Start block (about 30 minutes): run `npm run ctx:eval:all` and review current package recall by suite.
2. Deep block A (about 3 hours): implement one retrieval/tuning slice only.
3. Deep block B (about 3 hours): run eval/tests, capture accepted/rejected IDs with `cad ctx feedback add`, and rerun `npm run ctx:tune:all`.
4. Close block (about 60-90 minutes): run `npm run retrieval:gate:recall`, record outcomes, and update docs/artifacts if thresholds changed.

## Documentation Workflow

Generated/hybrid docs use marker-bounded sections:

- `<!-- BEGIN GENERATED:<block-id> -->`
- `<!-- END GENERATED:<block-id> -->`

Commands:

```powershell
npm run docs:generate
npm run docs:check
npm run docs:verify
npm run docs:report
```

## Adoption Signals and Metrics

Use custom paths when validating committed fixture data:

```powershell
node dist/cli.js metrics --json --sessions-dir docs/eval/fixtures/task-sessions --analytics-file docs/eval/fixtures/analytics/events.sample.jsonl --feedback-file docs/eval/fixtures/feedback/events.sample.jsonl
```

## Working with Stores

### Context Units

```powershell
node dist/cli.js ctx validate
node dist/cli.js ctx index
node dist/cli.js ctx add --from docs/examples/context-unit.yml
```

### Registries under `agent-cognition-research/registries/`

```powershell
node dist/cli.js goal validate
node dist/cli.js dec validate
node dist/cli.js comp validate
node dist/cli.js inv validate
```

Registry parsing is heading/fence sensitive. See `docs/SCHEMA_REFERENCE.md` and `docs/EDGE_CASES.md`.

## VS Code Extension Development

```powershell
npm run vscode:build
```

Then run `Run ContextOS VS Code Extension` from VS Code Run and Debug.

The extension remains a thin CLI wrapper by design.

## Adding New CLI Functionality

1. Extend/add schemas in `src/*/*Schema.ts`.
2. Implement store or engine logic in `src/` modules.
3. Wire CLI commands in `src/cli/*Commands.ts`.
4. Add tests in `test/`.
5. Update docs and traceability mappings.
6. Run `npm run local:verify`.

## Publishing and Versioning

The repository is publish-ready as package `context-aware-development` with MIT license and release automation.

See:

- `docs/DEPLOYMENT.md`
- `docs/RELEASE.md`
- `docs/CI_CD.md`

---

## Learning Notes (Added)

### Fast inner loop (recommended)

When iterating on CLI behavior, you usually want the shortest possible feedback loop:

```powershell
# run CLI directly from TypeScript (dev mode)
npx tsx src/cli.ts --help

# run a focused test file
npx vitest run test/contextStore.test.ts
```

Then, before opening a PR, run the heavier gates:

```powershell
npm run build
node dist/cli.js check
npm test
npm run docs:verify
```

### Debugging tips (where to look)

- CLI argument/flag behavior: `src/cli/*Commands.ts`
- Store parsing issues: `src/*/*Store.ts` and `src/shared/*`
- Format-sensitive Markdown issues: `src/shared/markdownCodeFence.ts` and `docs/EDGE_CASES.md`

### "Docs and traceability" as part of engineering

This repo treats docs as a governed system. If you add a new primitive or workflow:

- update the relevant doc (architecture/schema/cli/dev guide),
- and update traceability mappings so the generated matrix remains comprehensive.
