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

The contributor bar for ContextOS is higher than "make it work once."
A good change should:

- land in the right module boundary
- preserve the stable CLI/SDK product spine
- keep runtime behavior inspectable
- ship with the tests and docs needed to explain the change

## Working Model

Use this development loop:

1. identify the correct layer
2. make the smallest defensible change
3. update the public surface only if needed
4. add or update tests
5. update relevant docs
6. run the narrowest correct verification set, then the broader gate for the affected area

## Where Changes Belong

| Change type | Primary home |
| --- | --- |
| New CLI flags or command registration | `src/cli/` |
| Retrieval logic or package selection | `src/context-engine/` |
| Project discovery, cache, session, or doctor behavior | `src/runtime/` |
| Local-agent execution, provider interaction, or run artifacts | `src/agent/` |
| Stable programmatic APIs | `src/cad-sdk/` |
| Reusable cross-surface code | `packages/` |
| Cloud-only capabilities | `cloud/`, `src/local/`, `src/runner/` |
| VS Code wrapper behavior | `context-ide/vscode/` |
| Docs generation or checks | `scripts/`, `docs/`, `website/` |

If a change appears to span many unrelated layers, stop and simplify the design first.

## Customization And Extension Paths

### Change retrieval behavior

Typical files:

- `src/context-engine/retrieval.ts`
- `src/context-engine/evaluation.ts`
- `src/context-engine/retrievalTuning.ts`
- `docs/eval/profiles/`
- `docs/eval/suites/`

Verification:

```powershell
npm test
npm run ctx:eval:all
```

Because retrieval quality is measurable, subjective reasoning is not enough here.

### Add or modify a CLI command

Typical files:

- `src/cli/<area>Commands.ts`
- one or more domain modules under `src/`
- corresponding tests under `test/`

Rules:

- keep parsing and output formatting in the CLI layer
- keep business logic in reusable modules
- prefer JSON support for automation-facing commands

### Extend the SDK

Typical files:

- domain module where the real behavior lives
- `src/cad-sdk/index.ts`
- sometimes `src/cad-sdk/contextProvider.ts` or `src/cad-sdk/agentRunner.ts`

Rules:

- add the behavior to the correct domain module first
- export only stable, meaningful APIs
- do not leak private helpers into the public SDK just to satisfy a test

### Add a new store or schema-backed artifact

Recommended sequence:

1. define the schema and validation rules
2. implement parse/read/write behavior
3. decide whether it is authored state or runtime-owned state
4. expose it through CLI or SDK if appropriate
5. add tests
6. update docs

## Integrating ContextOS Into Other Applications

### Option 1: Call the CLI

Best when:

- the host application is not TypeScript
- you want the exact shipped command contract
- process isolation is a feature, not a drawback

Guidelines:

- call `cad` or `node dist/cli.js`
- prefer `--json`
- treat stdout as the result channel and stderr as diagnostics

### Option 2: Use the SDK

Best when:

- the host app is Node/TypeScript
- you need structured objects in memory
- you want to compose ContextOS workflows with your own logic

Guidelines:

- create `ContextProvider` with an explicit `projectRoot`
- use `AgentRunner` for local-agent execution
- wrap experimental exports behind your own abstractions

### Option 3: Build a thin UX wrapper

This is the intended extension/editor pattern:

- keep the CLI or shared module as the source of truth
- use the wrapper for presentation and workflow composition
- do not create a second implementation of retrieval or validation logic

## How To Add Features Safely

- Keep `src/cli.ts` limited to program composition and root options.
- Prefer additive changes over breaking changes on public surfaces.
- Preserve local-first behavior for the root product spine.
- Do not make core workflows require the cloud control plane.
- Do not introduce hidden mutations of runtime-owned state.
- Keep experimental features clearly labeled and isolated.

## Modifying Core Logic Without Breaking Existing Behavior

Use this checklist before changing anything compatibility-sensitive:

1. Is the behavior part of a stable CLI command family?
2. Is it exported from `src/cad-sdk/index.ts`?
3. Does it change the shape of `.cad/runs/` artifacts?
4. Does it change how project root, caches, or sessions resolve?
5. Does it affect generated docs or reference outputs?

If the answer is yes to any of those, treat the change as public-contract work, not local refactoring.

## Coding Standards And Maintainability Rules

- Use TypeScript consistently for the root product path.
- Validate persisted or external data at module boundaries.
- Prefer small, composable modules over giant command files.
- Use atomic writes where partial writes would corrupt state.
- Use file locks when multi-process mutation is possible.
- Keep authored state and runtime-owned state clearly separated.
- Update docs when user-facing behavior changes.

## Safe Extension Recipes

### Add a new CLI family

1. Create `src/cli/<area>Commands.ts`.
2. Register it in `src/cli.ts`.
3. Put business logic in domain modules.
4. Add command-level tests.
5. Update CLI docs and handbook references.

### Add a new runtime artifact

1. Decide whether it belongs under `.cad/`, `docs/`, or another path.
2. Define its owner: authored, generated, or runtime-owned.
3. Write it through a dedicated module such as `src/runtime/` or `src/agent/runStore.ts`.
4. Make the write deterministic and documented.
5. Update readers and tests.

### Add a new cloud-only feature

1. Keep the implementation in cloud-specific modules.
2. Expose a CLI hook only if it improves the stable operator experience.
3. Do not force the core CLI lane to know cloud-only implementation details.

### Add a new adapter or ecosystem integration

1. Keep the adapter isolated under `packages/adapters/`.
2. Depend on stable contracts where possible.
3. Avoid importing internal unstable implementation details unless necessary.

## Contributor Best Practices

- Read the handbook section for the layer you are changing before editing code.
- Prefer explicit file references and artifact inspection over assumptions.
- Keep changes narrow in scope, especially in `src/agent/` and `src/runtime/`.
- Do not paper over design uncertainty with a new helper placed in the wrong layer.
- When a change affects docs, update docs in the same branch, not later.

## Definition Of Done

A typical feature or fix is done when:

- the change is implemented in the correct module
- the public behavior is explained by tests
- relevant docs are updated
- the appropriate verification commands pass
- any new runtime artifacts or config knobs are documented

## What Not To Do

- Do not fork CLI logic inside the VS Code extension.
- Do not hand-edit generated or runtime-owned artifacts unless the docs say you should.
- Do not treat `.cad/cache/` as a source of truth.
- Do not add public exports casually.
- Do not blur the line between stable and experimental surfaces.
