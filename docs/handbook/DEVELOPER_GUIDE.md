---
doc_id: DOC-HANDBOOK-DEVELOPER-GUIDE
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
  - docs/handbook/MODULES.md
  - docs/handbook/CLI_SDK_REFERENCE.md
  - docs/DEVELOPER_GUIDE.md
  - src/cli.ts
---

# Developer Guide

## Development Goals

Contributors should be able to:

- understand where a change belongs
- extend the system without breaking the stable CLI/SDK contracts
- keep documentation, tests, and runtime behavior aligned

## How To Customize The Project

### Change retrieval behavior

Edit:

- `src/context-engine/retrieval.ts`
- related evaluation or tuning modules

Then run:

```powershell
npm test
npm run ctx:eval:all
```

### Add or change a CLI command

Edit:

- a `src/cli/*Commands.ts` file
- any required domain logic under `src/`

Then update:

- tests
- relevant docs

### Extend the SDK

Add logic in the correct domain module first, then re-export stable APIs from:

- `src/cad-sdk/index.ts`

Do not export private helpers just to make a test easier.

### Add a new store or schema-backed artifact

Typical path:

1. define the schema
2. implement parsing and persistence
3. wire CLI or SDK access
4. add tests and docs

## How To Integrate With Other Applications

### Option 1: Call the CLI

Best when:

- your host application is not TypeScript
- you want the public CLI contract exactly as shipped

Integration guidance:

- call `cad` or `node dist/cli.js`
- prefer JSON output when available
- treat stdout as command output and stderr as logs/diagnostics

### Option 2: Use the SDK

Best when:

- your host app is Node/TypeScript
- you want in-process access to structured data and context packages

Integration guidance:

- instantiate `ContextProvider` with the target project root
- use `buildPackage()` for retrieval and `AgentRunner` for local-agent execution
- keep experimental exports behind your own abstraction layer

## How To Add Features Safely

- keep new logic out of `src/cli.ts` unless it is command registration or root-option wiring
- prefer additive API changes over breaking ones
- isolate experimental features clearly
- do not make the core CLI depend on cloud availability
- avoid introducing hidden mutation of runtime-owned artifacts
- preserve the local-first path

## Coding Standards And Maintainability

- use TypeScript consistently
- validate external or persisted data at boundaries
- prefer small, composable modules over command-heavy monoliths
- keep filesystem writes atomic where corruption would matter
- use locks for cross-process file mutation
- document behavior changes when contracts or workflows change

## Definition Of Done For Typical Changes

- code change implemented
- tests added or updated
- docs updated
- relevant verification commands pass
- public-facing changes reflected in CLI/SDK documentation

## Safe Extension Recipes

### Add a new CLI family

1. create `src/cli/<area>Commands.ts`
2. register it in `src/cli.ts`
3. move business logic into domain modules
4. add integration tests for the command surface

### Add a new runtime artifact

1. define ownership and storage path
2. write through a runtime module such as `src/runtime/` or `src/agent/runStore.ts`
3. keep write behavior deterministic and documented
4. update any readers and UI/report surfaces

### Add a new cloud-only feature

1. keep the cloud-specific behavior in `cloud/`
2. expose CLI integration only if it makes sense
3. do not let the core local lane require cloud availability

## What Not To Do

- do not fork existing CLI logic inside the VS Code extension
- do not hand-edit generated artifacts if a generator owns them
- do not treat `.cad/cache/` as a source-of-truth store
- do not ship experimental APIs as if they were stable without labeling them
