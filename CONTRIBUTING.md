# Contributing to ContextOS

Thanks for contributing. This repo is both:

- a research codebase (theory + experimental framing), and
- a productizing MVP (CLI + SDK + IDE integration scaffold).

Contributions should improve **correctness, reproducibility, and long-horizon maintainability**.

## Development setup

Prereqs:

- Node.js (>= 20; CI runs Node 20 and 22)
- npm

```powershell
npm ci
npm run format:check
npm run lint
npm run build
npm test
node dist/cli.js check
```

Note: in restricted Windows sandboxes that block process spawning, `npm test` may fail with `spawn EPERM` (Vite may invoke `net use`). CI (Linux) and standard local environments are expected to work.

## What to work on

Good contribution areas:

- store/schema improvements with tests,
- retrieval/search quality improvements with measurable evaluation,
- CLI ergonomics (help output, error messages, `--json` stability),
- reproducibility tooling (fixtures, benchmarks),
- documentation improvements.

## Working with registries and context units

This repo treats structured Markdown/YAML stores as first-class artifacts.

Rules of thumb:

- Prefer using the CLI to edit stores (`cad ... add/update/deprecate`).
- Keep registry headings and YAML code fences intact (parsers locate them by heading).
- Always run:
  - `node dist/cli.js check`
  - `npm test`

## Pull request checklist

- [ ] `npm run format:check` passes
- [ ] `npm run lint` passes
- [ ] `npm run build` succeeds
- [ ] `node dist/cli.js check` passes
- [ ] `npm test` passes
- [ ] Docs updated if behavior or schemas changed
- [ ] New functionality includes tests (or a rationale why not)

## Code style

Current state:

- TypeScript is strict (`tsconfig.json`).
- Formatting is enforced with Prettier (`npm run format` / `npm run format:check`).
- Linting is enforced with ESLint (`npm run lint`).

## Version control practices

Recommended:

- use small PRs with a single purpose,
- link changes to goals/decisions when appropriate,
- update or add a decision record if the change is architectural or affects long-term constraints.

## Reporting issues

Please include:

- OS, Node/npm versions,
- `cad` command output and `--json` output when possible,
- minimal reproduction steps,
- whether `node dist/cli.js check` passes.

## License

MIT (see `LICENSE`).

---

## Practical contribution recipes (Added)

These are intentionally “copy/paste-able” workflows that match how the repo is validated in CI.

### 1) Docs-only improvements

If you changed only Markdown/prose and did not touch stores/schemas:

```powershell
# optional but recommended (updates hybrid docs blocks deterministically)
npm run docs:generate

# verify links, anchors, generated-block drift, and traceability coverage
npm run docs:verify
```

Edge case: hybrid docs (e.g., `docs/CLI_REFERENCE.md`) contain marker-bounded generated blocks. Edit prose **outside**
the generated blocks unless you also update the generator.

### 2) Add a new Context Unit (`Context/units/CTX-###.md`)

Use the CLI to avoid ID collisions and to keep the index deterministic:

```powershell
# author a draft YAML unit (see docs/examples/ and templates)
node dist/cli.js ctx add --from docs/examples/context-unit.yml

# validate + regenerate index + run full gate
node dist/cli.js ctx validate
node dist/cli.js ctx index
node dist/cli.js check
```

Common mistakes:

- putting Markdown prose into `Context/units/*.md` (they are YAML-only),
- adding a literal line `---` inside YAML blocks (it becomes a doc delimiter in multi-doc stores),
- forgetting to regenerate `Context/index.md`.

### 3) Update goals/decisions/invariants/components via the CLI

All registries are “YAML inside Markdown” and parsed with strict anchors. Prefer the CLI:

```powershell
# goals
node dist/cli.js goal add --from docs/examples/goal.yml
node dist/cli.js goal update GOAL-001 --from docs/examples/goal.yml
node dist/cli.js goal validate

# decisions
node dist/cli.js dec add --from docs/examples/decision.yml
node dist/cli.js dec validate

# invariants
node dist/cli.js inv add --from docs/examples/invariant.yml
node dist/cli.js inv validate

# components
node dist/cli.js comp add --from docs/examples/component.yml
node dist/cli.js comp validate
node dist/cli.js comp audit --json
```

If you must edit a registry by hand, read `docs/EDGE_CASES.md` first and avoid inserting extra `yaml` code fences
near the anchor headings/markers.

### 4) Iteration records (how to keep “long-horizon memory” consistent)

Iteration records are also machine-parsed YAML documents (in `.md` files). Recommended workflow:

```powershell
node dist/cli.js iter start --objective "..." --goal GOAL-001
# do work...
node dist/cli.js iter end --id ITER-004 --out Iterations/units/ITER-004.md
node dist/cli.js iter index
node dist/cli.js check
```

Invariant to remember: there should be at most one `in_progress` iteration at a time.
