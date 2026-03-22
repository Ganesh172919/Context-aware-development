---
doc_id: DOC-HANDBOOK-INSTALLATION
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
  - docs/handbook/README.md
  - package.json
  - src/runtime/doctor.ts
---

# Installation And Local Setup

## Supported Environments

### Required for the stable CLI/SDK path

- Node.js 20 or newer
- npm
- Git

### Optional, depending on what you use

- Docker Desktop for `cad local up` and local cloud workflows
- Supabase CLI, or the ability to resolve `npx supabase`
- Python 3.11+ for the experimental labs lane in `platform/`
- VS Code if you want to work on the extension

The core CLI and SDK do not require Docker, Supabase, or the cloud apps.

## Quick Start

If you only need the stable local product spine, use this sequence from the repository root:

```powershell
npm ci
npm run build
node dist/cli.js doctor --json
node dist/cli.js check
npm test
node dist/cli.js ctx package --task "Understand the repository architecture" --format summary
```

That confirms:

- the Node/npm/Git baseline is correct
- the TypeScript build succeeds
- repository invariants pass
- tests execute
- retrieval works against the local project state

## Full Step-By-Step Local Setup

### 1. Clone and enter the repository

```powershell
git clone https://github.com/Ganesh172919/Context-aware-development.git
cd Context-aware-development-
```

### 2. Install workspace dependencies

```powershell
npm ci
```

This installs the root toolchain plus all configured npm workspaces, including:

- internal TypeScript packages under `packages/`
- the cloud web app
- the cloud worker
- the VS Code extension workspace
- the Docusaurus website

### 3. Build the stable root product

```powershell
npm run build
```

This builds:

- `packages/plugins`
- `packages/contracts`
- `packages/core-engine`
- `packages/orchestration`
- the root TypeScript output under `dist/`

### 4. Run environment diagnostics

```powershell
node dist/cli.js doctor --json
```

The doctor checks:

- Node version
- Git
- npm
- repository manifest files such as `package.json` and `.cad/project.json`
- optional Python availability
- optional Docker and Supabase readiness when local-stack prerequisites are requested

### 5. Validate repository invariants

```powershell
node dist/cli.js check
```

This is the shortcut for invariant validation and confirms the repo is not already in a broken state before you start changing anything.

### 6. Run the main test suite

```powershell
npm test
```

### 7. Explore the CLI

```powershell
node dist/cli.js --help
node dist/cli.js ctx --help
node dist/cli.js agent --help
node dist/cli.js local --help
```

### 8. Run a first retrieval workflow

```powershell
node dist/cli.js ctx package --task "Trace the local agent execution flow" --budget-tokens 1200 --format summary
```

### 9. Run a first profile-only agent flow

```powershell
node dist/cli.js agent local profile --requirement "Add a smoke test for package install" --validation-profile fast --budget-tokens 1200 --json
```

This is the safest first agent command because it exercises the run preparation logic without asking the agent to apply a patch plan.

## Development-Time Execution Without A Build

When you are iterating on TypeScript files and want a faster loop, run the CLI through `tsx`:

```powershell
npx tsx src/cli.ts --help
npx tsx src/cli.ts ctx package --task "Inspect retrieval behavior" --format summary
```

Use this for inner-loop work.
Use `npm run build` before broader validation or release-related checks.

## Configuring Provider Secrets

If you plan to run provider-backed local-agent flows instead of the mock path, create a local secrets file:

```powershell
Copy-Item .cad\secrets.example.json .cad\secrets.json
```

Then edit `.cad/secrets.json` and keep only the providers you actually use.
The current template includes keys for:

- OpenAI
- Anthropic
- Gemini
- Ollama

Do not commit `.cad/secrets.json`.

## Optional: Bring Up The Local Cloud Stack

If you want to run the optional cloud control plane locally:

### Lite mode

```powershell
node dist/cli.js local up --lite --demo --json
node dist/cli.js ui --once
```

Lite mode is the lowest-friction way to see the local web surface.

### Full mode

Before full mode, make sure Docker Desktop is running and Supabase is available.
Then run:

```powershell
node dist/cli.js local up --json
node dist/cli.js local status --json
```

This path can start:

- the Next.js web app
- the cloud worker
- a local runner daemon
- the Supabase-backed backend path

## Optional: Verify Secondary Lanes

Use these only if you are touching the corresponding areas:

```powershell
npm run vscode:package
npm run website:build
npm run cloud:web:typecheck
npm run cloud:web:test
npm run cloud:worker:typecheck
npm run cloud:worker:test
npm run labs:python:smoke
```

## Optional: Test The Packaged Install Path

To verify the npm package behavior rather than repository-local execution:

```powershell
npm pack
npm i -g context-aware-development
cad --help
cad check
```

This is useful for release verification and for catching packaging mistakes that do not appear when running from source.

## Local Setup Checklist

Use this as the baseline "ready to work" checklist:

- `npm ci` completed successfully
- `npm run build` produced `dist/cli.js`
- `node dist/cli.js doctor --json` shows no blocking failures
- `node dist/cli.js check` passes
- `npm test` passes for the baseline repo state
- `.cad/secrets.json` exists if you need provider-backed agent execution

## Compatibility Notes

- Node.js 20+ is required by the root package.
- The repository is developed as an ESM TypeScript project.
- The stable CLI/SDK lane is independent of Docker and Supabase.
- The cloud-local lane has heavier prerequisites and more moving parts.
- The Python labs runtime is optional and not part of the stable release contract.

## If Setup Fails

Start with this sequence:

```powershell
node --version
npm --version
git --version
node dist/cli.js doctor --json
npm run typecheck
```

Then continue with `docs/handbook/TROUBLESHOOTING.md` for issue-specific fixes.
