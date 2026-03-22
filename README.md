# ContextOS

ContextOS is a local-first, CLI-first developer product for AI-assisted coding workflows.

The core promise is explicit: ContextOS helps solo developers cut agent token waste through context selection, prompt compression, cache reuse, run tracing, and budget enforcement.

The flagship surface is the `cad` CLI plus the TypeScript SDK. The VS Code extension, Cloud control plane, research corpus, and Python labs runtime remain active in this repository, but they are treated as secondary lanes instead of the first-run definition of product health.

The canonical v1 launch path is CLI-first:

- `cad doctor`
- `cad local up --lite --demo`
- `cad ui`
- `cad agent local profile --validation-profile fast`
- `cad agent local run --validation-profile fast`
- `cad optimize queue list`

## Product Pillars

- `Retrieve`: deterministic context packaging with token-aware budgets, retrieval diagnostics, cache reuse, and feedback-driven tuning.
- `Run`: review-first local agent execution with staged worktrees, validation, task sessions, and versioned run artifacts under `.cad/runs/`.
- `Optimize`: token/cost profiling, waste attribution, optimization recommendations, and local value scoreboards.

## Secondary Lanes

- `cloud-control-plane`: optional hosted control plane for project sync, runners, artifacts, usage, and billing.
- `ide`: VS Code wrapper over stable CLI commands.
- `website-docs`: product docs, architecture, references, and marketing site.
- `research`: theory, protocols, registries, and reproducibility corpus under `agent-cognition-research/`, plus generated case-study artifacts under `research/`.
- `labs-python`: separate experimental Python runtime lane under `platform/`.

## Stable v1 Contracts

- `cad` command groups and JSON envelopes
- SDK exports from `context-aware-development`
- Local run artifacts for staged local-agent runs
- Cloud v3 request/response contracts for new feature work

## Experimental v1 Contracts

- kernel orchestration path in `src/agent/kernel/`
- advanced autonomous agent path
- daemon-driven IDE behaviors and proactive panels
- Python labs runtime APIs under `platform/`

## Quickstart

Core localhost prerequisites:

- Node.js 20+
- npm
- Git for staged local-agent runs

Optional prerequisites:

- Python 3.11+ for the labs smoke test
- Docker Desktop running, plus either a global Supabase CLI or the ability to resolve `npx supabase`, for `cad local up`

```powershell
npm ci
npm run build
npm test
node dist/cli.js doctor --json
node dist/cli.js check
```

Canonical localhost flow:

```powershell
node dist/cli.js local up --lite --demo --json
node dist/cli.js ui --once
node dist/cli.js demo seed --json
node dist/cli.js ctx package --task "Trace token hotspots in local agent runs and imported sessions" --budget-tokens 1200 --format summary
node dist/cli.js agent local profile --requirement "Add a smoke test for package install" --validation-profile fast --budget-tokens 1200 --json
node dist/cli.js agent local run --requirement "Add a smoke test for package install" --validation-profile fast --budget-tokens 1200 --emit-trace --json
node dist/cli.js optimize report --id <run-id>
node dist/cli.js optimize compare --before demo_codex_prefix --after <run-id>
node dist/cli.js ui --id <run-id>
node dist/cli.js metrics --agent-cost --json
```

Secondary lane verification:

```powershell
npm run vscode:package
npm run website:build
npm run cloud:web:typecheck
npm run cloud:worker:test
npm run labs:python:smoke
```

## Install And Use

For packaged usage:

```powershell
npm i -g context-aware-development
cad --help
cad check
```

For programmatic usage:

```ts
import { ContextProvider } from 'context-aware-development';

const provider = new ContextProvider({ projectRoot: process.cwd() });
const profile = await provider.profileLocalRun({
  task: 'Trace the local agent execution flow',
  budgetTokens: 1200,
  modelPreference: 'balanced'
});

console.log(profile.optimization.recommendations);
```

## Provider Secrets

The core CLI/SDK lane resolves secrets in this order:

1. environment variables
2. `.cad/secrets.json`
3. provider-specific defaults only when a provider does not require credentials

Start from the checked-in template:

- `.cad/secrets.example.json`

Copy it to `.cad/secrets.json`, fill only the provider keys you actually use, and keep that file untracked.

## Shipping Boundaries

The root npm package intentionally ships the CLI and SDK entrypoints built from:

- `src/cli.ts`
- `src/cad-sdk/index.ts`

Other active surfaces are kept in their own app/package boundaries:

- `cloud/apps/web/`
- `cloud/apps/worker/`
- `context-ide/vscode/`
- `website/`
- `platform/`

If code is active and not part of the root shipped artifact, it should live behind one of those explicit boundaries and carry its own CI gate.

## Repository Map

| Path                        | Role                                                       |
| --------------------------- | ---------------------------------------------------------- |
| `src/`                      | core CLI, SDK, retrieval, local agent, runtime support     |
| `packages/`                 | internal TypeScript packages bundled into the root release |
| `cloud/`                    | optional Cloud control plane and OpenAPI contracts         |
| `context-ide/vscode/`       | VS Code wrapper for stable CLI workflows                   |
| `website/`                  | docs site and landing page                                 |
| `agent-cognition-research/` | theory and reproducibility corpus                          |
| `research/`                 | generated paper, diagrams, and measured release results    |
| `platform/`                 | experimental Python labs/runtime lane                      |
| `docs/`                     | architecture, API reference, operations, release evidence  |
| `scripts/`                  | generation, verification, release, and docs tooling        |

## Release Discipline

The repository now carries one CI workflow and one release/deploy workflow. The release bar covers:

- root format, lint, typecheck, build, tests, and coverage
- docs generation and docs tests by default
- `npm pack` verification plus install-from-package smoke
- VS Code extension packaging smoke
- website typecheck/build smoke
- cloud web and worker typecheck/tests
- dependency audit and license metadata checks
- Python labs smoke test
- cloud container build and health probes during release

## Documentation

Start with:

- `docs/GETTING_STARTED.md`
- `docs/handbook/README.md`
- `docs/ARCHITECTURE.md`
- `docs/IMPLEMENTATION_DEEP_DIVE.md`
- `docs/TOKEN_INTELLIGENCE.md`
- `docs/LOCAL_AGENT_WALKTHROUGH.md`
- `docs/NEXT_GEN_PRODUCT_PLAN.md`
- `docs/TRACE_SCHEMA.md`
- `docs/CLI_REFERENCE.md`
- `docs/API_REFERENCE.md`
- `docs/DAEMON_PROTOCOL.md`
- `docs/FILE_INVENTORY.md`
- `cloud/README.md`
- `context-ide/vscode/README.md`
- `platform/README.md`
- `research/README.md`

## License

MIT. See `LICENSE`.
