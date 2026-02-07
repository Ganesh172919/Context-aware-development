# Developer Guide (ContextOS)

This guide is for engineers working on the `cad` CLI, stores, SDK, and the VS Code extension scaffold.

## Prerequisites

- Node.js (CI uses Node 22)
- npm

## Install and build

```powershell
npm ci
npm run build
```

This compiles TypeScript from `src/` to `dist/` using `tsconfig.json` (Node ESM via `moduleResolution: NodeNext`).

## Run CLI (dev vs build)

### Dev (tsx)

Fast iteration without emitting `dist/`:

```powershell
npx tsx src/cli.ts --help
npx tsx src/cli.ts ctx package --task "Add new invariant check" --format summary
```

### Built (node dist)

Matches CI and release posture:

```powershell
node dist/cli.js --help
node dist/cli.js check
```

## Test suite

The repo uses `vitest`.

```powershell
npm test
```

Notes:

- Tests cover stores (CRUD + validation) and retrieval/metrics logic.
- There is no coverage configuration in the current setup (see `docs/QUALITY_REVIEW.md`).
- On Windows in restricted sandboxes that block `child_process.spawn`, vitest/tsx can fail with `spawn EPERM` (Vite/esbuild may spawn helpers and Vite may invoke `net use`). Run tests in a standard local environment or CI in that case.

## Repository hygiene commands (recommended)

Before opening a PR:

```powershell
node dist/cli.js check
npm test
```

`cad check` validates:

- registries parseability + invariants checks,
- context units schema validity,
- component registry consistency,
- iteration store validity,
- index drift (`Context/index.md`, `Iterations/index.md`).

## Working with the stores

### Context units

Context units are YAML documents stored in `.md` files under `Context/`.

Common workflow:

```powershell
# validate + index
node dist/cli.js ctx validate
node dist/cli.js ctx index

# create a unit from a YAML draft file
node dist/cli.js ctx add --from docs/examples/context-unit.yml
```

### Registries under `agent-cognition-research/registries/`

Goals/decisions/components/invariants are stored as YAML **inside Markdown code fences**.
The stores locate the correct fence by specific headings; do not rename those headings without updating code.

Typical:

```powershell
node dist/cli.js goal validate
node dist/cli.js dec validate
node dist/cli.js comp validate
node dist/cli.js inv validate
```

## VS Code extension development

Build:

```powershell
npm run vscode:build
```

Debug:

- open the repository in VS Code,
- run **Run ContextOS VS Code Extension** (configured in `.vscode/launch.json`).

The extension shells out to `cad` (by default to `dist/cli.js` if present).

## Adding new CLI functionality

Recommended approach:

1. Decide whether the feature is:
   - a new store (new schema + new registry file), or
   - a new operation on existing stores.
2. Add/extend a Zod schema in `src/<domain>/...Schema.ts`.
3. Implement store I/O in `src/<domain>/...Store.ts` with strict parsing and safe writes.
4. Wire new commands in `src/cli/<domain>Commands.ts` using `commander`.
5. Add tests under `test/`:
   - include a temp-directory test for write paths (see existing tests).
6. Include the new checks in `cad inv check` if it’s an invariant-like property.

## Publishing and versioning (future-facing)

The repo currently isn’t configured as a published npm package (see `README.md` license note).
For productization, prefer:

- SemVer,
- changelog automation,
- release artifacts (npm package + VS Code extension package),
- CI gates for `cad check` and tests.

See `docs/ROADMAP.md` for a staged plan.
