---
doc_id: DOC-HANDBOOK-CLI-SDK
owner: ContextOS Maintainers
audience:
  - engineer
  - integrator
  - contributor
status: active
last_verified: 2026-03-22
review_cycle_days: 30
source_of_truth: narrative
depends_on:
  - docs/handbook/MODULES.md
  - docs/CLI_REFERENCE.md
  - docs/API_REFERENCE.md
  - src/cad-sdk/index.ts
---

# CLI And SDK Reference Guide

## CLI Entry Point

Root command:

```powershell
node dist/cli.js --help
```

Installed binary:

```powershell
cad --help
```

## Most Important CLI Families

- `cad ctx`: context store, packaging, eval, tuning, review
- `cad goal`, `cad dec`, `cad inv`, `cad comp`, `cad iter`: registry and store workflows
- `cad agent`: local-agent profile/run/apply/eval
- `cad task`: task-session lifecycle
- `cad optimize`: waste and optimization reporting
- `cad metrics`: local metrics and analytics
- `cad doctor`: environment and readiness checks
- `cad local`: local cloud-style stack bootstrap
- `cad ui`: terminal dashboard

## Common CLI Commands

### Validate the repository state

```powershell
node dist/cli.js check
```

### Build a context package

```powershell
node dist/cli.js ctx package --task "Understand retrieval behavior" --format summary
```

### Profile a local-agent run

```powershell
node dist/cli.js agent local profile --requirement "Add a smoke test" --validation-profile fast --json
```

### Execute a local-agent run

```powershell
node dist/cli.js agent local run --requirement "Add a smoke test" --validation-profile fast --emit-trace --json
```

### Review optimization output

```powershell
node dist/cli.js optimize queue list
node dist/cli.js optimize report --id <run-id>
```

### Start a task session

```powershell
node dist/cli.js task start --task "Investigate retrieval drift" --json
```

## SDK Entry Point

Package import:

```ts
import { ContextProvider, AgentRunner } from 'context-aware-development';
```

## Common SDK Usage

### Build a context package in code

```ts
import { ContextProvider } from 'context-aware-development';

const provider = new ContextProvider({ projectRoot: process.cwd() });

const pkg = await provider.buildPackage({
  task: 'Trace token hotspots in local agent runs',
  budgetTokens: 1200,
  diagnostics: true,
  explain: true
});

console.log(pkg.units.map((entry) => entry.unit.id));
```

### Run a local agent programmatically

```ts
import { AgentRunner } from 'context-aware-development';

const runner = new AgentRunner({ projectRoot: process.cwd() });
const result = await runner.run('Add a package-install smoke test');

console.log(result.runId, result.summary.status);
```

### Start and close task sessions

```ts
import { ContextProvider } from 'context-aware-development';

const provider = new ContextProvider({ projectRoot: process.cwd() });

const started = await provider.startTaskSession({
  task: 'Improve retrieval recall for debugging tasks'
});

await provider.closeTaskSession({
  id: started.session.id,
  success: true
});
```

## Integration Patterns

### Pattern 1: CLI orchestration from another tool

Use this when:

- you want the same behavior as the user-facing CLI
- you do not need in-process TypeScript APIs

Benefits:

- strong parity with the public CLI contract
- useful for wrappers and automation

### Pattern 2: SDK integration inside a TypeScript app

Use this when:

- you want direct programmatic control
- you need structured results in memory

Benefits:

- no shelling out
- easier composition inside Node/TypeScript services and tools

### Pattern 3: Thin editor wrapper

This is the intended VS Code approach:

- keep the CLI as the logic source of truth
- render or compose results in the editor
- do not fork retrieval or validation logic inside the extension host

## Reference Stability Notes

Stable by intent:

- root CLI command families
- SDK exports re-exported from `src/cad-sdk/index.ts`

Less stable or explicitly experimental:

- cognition graph helpers
- planner helpers
- experimental agent orchestration exports
- daemon and runner related surfaces

If you integrate experimental APIs, isolate them behind your own compatibility layer.
