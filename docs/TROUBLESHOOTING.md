---
doc_id: DOC-TROUBLESHOOTING
owner: ContextOS Maintainers
audience:
  - engineer
  - maintainer
status: active
last_verified: 2026-02-11
review_cycle_days: 30
source_of_truth: narrative
depends_on: []
---

# Troubleshooting (ContextOS / cad)

This guide lists common problems you may hit while working with this repo, what they mean, and how to fix them.

---

## â€œHeading not found: â€¦â€ (registry parsing)

**Meaning:** The CLI could not find the exact anchor heading in a registry file.

**Fix:**

1. Open the relevant registry under `agent-cognition-research/registries/`.
2. Ensure the required heading exists _exactly_ (same characters, same `#` depth).
   - Goals: `## Current Goals`
   - Decisions: `## Current Decision History`
   - Invariants: `## Current Invariants`
   - Components: `### Active Components`, `### Proposed Components`, `### Deprecated Components`

---

## â€œCode fence not found after heading â€¦â€ (registry parsing)

**Meaning:** The CLI found the heading but could not find a matching code fence like ```yaml after it.

**Fix:**

- Ensure the registry uses a triple-backtick code fence whose opening line is exactly:
  - ```yaml

    ```

- Ensure the fence appears _after_ the anchor heading.
- Ensure the fence is properly closed with a line containing only ``` .

**Important:** Do not add another ```yaml fence between the heading and the real registry fence.

---

## â€œInvalid context unit â€¦â€ (Context Store schema validation)

**Meaning:** A `Context/` YAML document failed schema validation.

**Fix:**

1. Run `node dist/cli.js ctx validate` to get a full error with file and doc index (if multi-doc).
2. Compare your file to:
   - `docs/examples/context-unit.yml`
   - `docs/SCHEMA_REFERENCE.md`
3. Pay attention to:
   - ID format (`CTX-###`)
   - required nested fields (`scope`, `source`, `evidence`, `validity`)
   - date strings (`YYYY-MM-DD`)

---

## â€œContext index out of dateâ€ (index drift)

**Meaning:** `Context/index.md` does not match current context units.

**Fix:**

```powershell
node dist/cli.js ctx index
node dist/cli.js check
```

Do not manually edit `Context/index.md` (it is generated).

---

## â€œIteration index out of dateâ€ (index drift)

**Fix:**

```powershell
node dist/cli.js iter index
node dist/cli.js check
```

---

## â€œAt most one in_progress iteration â€¦â€ (iteration invariant)

**Meaning:** You have multiple iteration records marked `in_progress`.

**Fix:**

- End the previous iteration (or manually update one recordâ€™s `status` to a terminal state), then rerun:

```powershell
node dist/cli.js iter validate
```

---

## CLI flags â€œdisappearâ€ when using `npm run`

Some npm versions interpret `--flag` as npm config and strip it from the underlying command.

**Fix options:**

- Prefer direct invocation:
  - `node dist/cli.js ...`
  - `npx tsx src/cli.ts ...` (dev mode)
- Or insert an extra `--`:
  - `npm run cad -- ctx package -- --json`

---

## `npm test` fails with `spawn EPERM` (restricted environment)

**Meaning:** The environment blocks spawning subprocesses (`child_process.spawn`), which can break tooling that relies on helper processes (Vite/esbuild, `tsx`, `vitest`).

**Fix:**

- Run tests in CI (Linux) or a normal local environment.
- In constrained sandboxes, use:

```powershell
npm run build
node dist/cli.js check
```

This validates schemas, registries, and generated index drift even without `vitest`.

---

## Weird characters like â€œÃ¢â‚¬Å“â€ in Windows PowerShell output

**Meaning:** Your terminal is decoding UTFâ€‘8 content as a legacy code page.

**Fix:**

- Use a UTFâ€‘8 capable terminal (Windows Terminal / VS Code terminal), or
- In PowerShell, explicitly read files as UTFâ€‘8 (`Get-Content -Encoding UTF8 ...`), or
- Temporarily switch code page: `chcp 65001`

The repository files are intended to be UTFâ€‘8.

---

## VS Code extension canâ€™t find `cad`

**Fix:**

- Build first: `npm run build`
- In VS Code settings, set:
  - `contextos.cadCommand` to the full path of your `cad` executable (or to `node dist/cli.js`).

See `docs/VSCODE_EXTENSION.md` for details.
