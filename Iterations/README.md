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

---

## Learning Notes (Added)

### What an iteration record is “for” (the operational intent)

An iteration record is not a sprint report. It is a **memory anchor** that lets a future maintainer/agent answer:

- What was the objective?
- What changed (files, stores, registries)?
- What decisions or constraints were created/updated because of it?
- What is the outcome and confidence?

The goal is to reduce “archaeology time” from hours to minutes.

### Anatomy of an iteration record (how to read the YAML)

Iteration unit files (`Iterations/units/ITER-###.md`) are machine-parsed YAML documents. The fields are intentionally
link-heavy:

- `goals_served`: ties work to control signals (what success means).
- `decisions_created`: preserves “why” so you donâ€™t re-litigate tradeoffs.
- `components_touched`: keeps architecture maps honest.
- `context_updated`: points to decision-shaping memory that should be retrieved next time.

Illustrative example (shape only):

```yaml
id: ITER-004
objective: Improve registry parsing error messages
status: completed
goals_served: [GOAL-001]
decisions_created: [DEC-012]
components_touched: [COMP-003]
context_updated: [CTX-018]
timestamps:
  started: 2026-02-12
  completed: 2026-02-12
outcome:
  success: true
  unexpected_results:
    - "Docs drift check revealed a previously broken anchor"
notes: "Tightened error envelopes; updated docs to explain anchors."
```

### Common pitfalls (edge cases)

- **Multiple `in_progress` records**: the store enforces “at most one in progress”. Close or mark complete before starting another.
- **Forgetting the index**: after adding a unit file, regenerate `Iterations/index.md` via `cad iter index`.
- **Broken links**: if you reference a GOAL/DEC/COMP/CTX ID that doesnâ€™t exist, `cad check` will fail on link integrity.

### Tip: pair iterations with `cad task` workflows

If you want a more opinionated “start/checkpoint/close” flow that bundles retrieval + iteration capture, explore:

```powershell
node dist/cli.js task --help
```

This is especially useful for solo workflows where you want “context package + invariant summary + iteration capture”
to happen consistently.
