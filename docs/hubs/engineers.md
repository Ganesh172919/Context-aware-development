---
doc_id: DOC-HUB-ENGINEERS
owner: ContextOS Maintainers
audience:
  - engineer
  - contributor
status: active
last_verified: 2026-02-10
review_cycle_days: 30
source_of_truth: narrative
depends_on:
  - docs/ARCHITECTURE.md
  - docs/CLI_REFERENCE.md
  - docs/API_REFERENCE.md
---

# Engineer Hub

Use this path for architecture, implementation surfaces, and verification workflows.

## Primary Path (max 10 links)

1. `docs/ARCHITECTURE.md`
2. `docs/IMPLEMENTATION_DEEP_DIVE.md`
3. `docs/CLI_REFERENCE.md`
4. `docs/API_REFERENCE.md`
5. `docs/SCHEMA_REFERENCE.md`
6. `docs/CONFIGURATION.md`
7. `docs/DEVELOPER_GUIDE.md`
8. `docs/CI_CD.md`
9. `docs/REPRODUCIBILITY.md`
10. `docs/VSCODE_EXTENSION.md`

## Supplemental Navigation

- `docs/handbook/README.md` - structured end-to-end handbook for setup, architecture, extension, testing, and deployment.
- `docs/FILE_INVENTORY.md` (generated) - complete file index with editability status and summaries.

## Verification Commands

```powershell
npm run build
node dist/cli.js check
npm test
npm run docs:generate
npm run docs:check
```

---

## Learning Notes (Added)

### What to do first (practical onboarding)

If you are new to the codebase, the fastest path to "productive" is:

1. Run `node dist/cli.js check` once and make sure it passes (baseline).
2. Skim `src/cli/*.ts` to see the public command surface.
3. Pick one store (Context, Goals, Decisions, Invariants, Components, Iterations) and follow the path:
   `*Schema.ts` -> `*Store.ts` -> `src/cli/*Commands.ts` -> corresponding tests.

### Common engineering tasks and where to look

- Add a new CLI option: `src/cli/*Commands.ts` + `docs/CLI_REFERENCE.md`
- Change a schema: `src/*/*Schema.ts` + `docs/SCHEMA_REFERENCE.md` + tests
- Tune retrieval: `src/context-engine/retrieval.ts`, `docs/eval/README.md`, `cad ctx tune`
- Improve determinism/perf: `cad perf bench`, `docs/BENCHMARKING.md`, perf baseline artifacts

### "Definition of done" for changes

For most code changes, aim to leave a trail in three places:

- tests (mechanical correctness),
- stores/registries (persistent rationale/constraints if applicable),
- docs (human comprehension).
