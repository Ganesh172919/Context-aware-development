# Context Folder

## Purpose

This folder stores high-signal, project-specific context units that shape
agent decisions. It is the live memory store for this repository.

Context units are atomic and scoped. They are not narrative documentation.

---

## Key Files

- `Context/index.md` (registry of context units)
- `Context/seed_context.md` (initial, sourced context units)
- `Context/units/` (one-file-per-unit context units)

Templates and protocols:
- `agent-cognition-research/templates/context_unit_template.md`
- `agent-cognition-research/protocols/context_capture_protocol.md`

CLI:
- `npm run cad -- ctx <command>` (list/get/search/semsearch/add/update/deprecate/validate/index/package)
- For `ctx package` flags (`--task`, `--format`, `--budget`), prefer `npx tsx src/cli.ts ...` or `node dist/cli.js ...` (see root README note). If using `npm run`, use an extra `--` before flags (e.g. `npm run cad -- ctx package -- --task "..." --format summary`).

Reference:
- `docs/SCHEMA_REFERENCE.md` (authoritative schema + storage rules)
- `docs/CLI_REFERENCE.md` (complete CLI reference)

---

## How to Add Context

1. Use the context unit template.
2. Ensure the statement is decision-shaping.
3. Include scope and source references.
4. Add the unit to `Context/index.md`.

### ContextOS tooling note (this repository)

In this repo, `Context/index.md` is a generated artifact:
- do not hand-edit it,
- regenerate it after changes via:

```powershell
node dist/cli.js ctx index
```

`cad check` will fail if the index drifts from the store.

---

## Review Cadence

- High-impact context: review on change
- Stable principles: review annually
- Operational constraints: review quarterly

---

## What Not to Store

- Debugging notes
- Narrative explanations
- Derivable facts that do not shape decisions

---

*If it does not change a decision, it does not belong here.*
