# Iterations Folder

## Purpose

This folder stores iteration records: coherent units of work with explicit objective,
start/end state, outcomes, and links to goals/decisions/context.

This is the persistent memory layer for long-horizon development work.

Related protocol/spec:
- `agent-cognition-research/protocols/iterative_memory.md`

---

## Key Files

- `Iterations/index.md` (registry/index of iteration records)
- `Iterations/units/ITER-XXX.md` (one file per iteration record)

---

## CLI

```powershell
# start/end an iteration (auto-captures git snapshot when available)
npm run cad -- iter start --objective "..."
npm run cad -- iter end ITER-001 --success true

# list/validate/index
npm run cad -- iter list
npm run cad -- iter validate
npm run cad -- iter index
```

Reference:
- `docs/CLI_REFERENCE.md` (complete CLI reference)
- `agent-cognition-research/protocols/iterative_memory.md` (theory/protocol)

## Notes (practical)

- `Iterations/index.md` is generated. Prefer `cad iter index` over manual edits.
- If `npm run cad -- ...` strips flags or `tsx` cannot run in your environment, use:

```powershell
node dist/cli.js iter --help
```
