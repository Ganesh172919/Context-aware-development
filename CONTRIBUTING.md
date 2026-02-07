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
