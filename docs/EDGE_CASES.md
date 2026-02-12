---
doc_id: DOC-EDGE-CASES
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

# Edge Cases & Failure Modes (ContextOS / cad)

This document is a practical complement to `docs/ARCHITECTURE.md` and `docs/SCHEMA_REFERENCE.md`.
It focuses on **real edge cases** that arise because this repo treats Markdown/YAML as a machine-parsed datastore.

---

## 1) Markdown registry parsing uses marker anchors (with heading fallback)

Registries under `agent-cognition-research/registries/` are parsed by:

- locating a CAD marker block first (preferred): `<!-- CAD:BEGIN <marker> -->` ... `<!-- CAD:END <marker> -->`,
- locating the first `yaml` code fence inside that marker block.

If a marker is missing, tooling falls back to:

- locating an exact heading line, then
- locating the first `yaml` code fence after that heading.

Practical implications:

- Keep marker comments stable; they are now the primary anchors.
- Keep heading names stable for backward compatibility and human readability.
- Inside marker blocks, do not insert extra `yaml` fences before the registry list.
- Outside marker blocks, you may add prose and examples safely.

If parsing fails, you’ll see errors such as:

- "Heading not found: ..."
- "Code fence not found after heading ..."
- "Unclosed code fence ..."
- "Marker end not found: <!-- CAD:END ... -->"
- "Code fence not found inside marker ..."

See `docs/TROUBLESHOOTING.md` for quick fixes.

---

## 2) YAML document splitting uses `---` markers (trimmed lines)

Context parsing for `Context/` treats any line that trims to `---` as a document boundary.

### `Context/seed_context.md`

This file intentionally supports a Markdown preamble **before** the first `---`.
After the first `---`, everything must be YAML documents separated by `---`.

Edge case: adding a `---` inside YAML content (as a literal line) will be interpreted as a doc delimiter.

### `Context/units/CTX-###.md`

These are expected to be YAML-only (single document).
If you add Markdown prose, parsing will fail.

If you need annotations:

- use YAML comments (`#`), or
- link to explanatory docs elsewhere.

---

## 3) Line endings (CRLF vs LF) affect round-trips

Some helpers preserve the detected EOL (`\n` vs `\r\n`) when rewriting code-fenced YAML sections.

Practical implications:

- running tools on Windows vs Linux may change EOL in touched files,
- diffs may appear “noisy” if tooling rewrites sections.

If you care about consistent diffs:

- normalize line endings at the git level (e.g., `.gitattributes`), or
- keep generated rewrites confined to indexes (`Context/index.md`, `Iterations/index.md`).

---

## 4) Index drift is intentional and enforced

Two index files are designed to be **regeneratable** and therefore drift-prone if edited manually:

- `Context/index.md`
- `Iterations/index.md`

`cad check` validates they match the current stores.
If they drift:

- regenerate via `cad ctx index` and/or `cad iter index`.

---

## 5) Retrieval is budgeted by _character count_, not tokens

`cad ctx package` enforces a **character budget** (applies to YAML size) and a max unit count.

Edge cases:

- character budget is not the same as LLM prompt token budget (tokenization differs),
- a small number of verbose units can dominate the budget,
- summaries may omit key detail that is present in YAML format.

Practical mitigations:

- tune `--budget`, `--max-units`, and `--layer`,
- keep context units concise and structured,
- use the `related:` field to allow targeted expansion rather than duplicating content.

---

## 6) Deterministic semantic-ish search has collisions

`cad ctx semsearch` uses deterministic feature hashing:

- there is no embedding model,
- collisions are expected by design (multiple tokens map to the same dimension).

Edge cases:

- very short queries can be unstable (few tokens -> sparse vectors),
- domain-specific terms may collide, causing surprising matches,
- stemming/lemmatization is not performed (token forms matter).

Mitigations:

- increase `--dims` for lower collision rates,
- include multiple terms in the query,
- combine with full-text `cad ctx search`.

---

## 7) Bundle import conflicts are content-based, not timestamp-based

Bundle import is designed to be non-destructive:

- it adds missing IDs,
- it detects conflicts when an ID exists locally but content differs after stable normalization.

Edge cases:

- whitespace or key ordering differences should not conflict if normalization is stable,
- semantic differences (real field changes) will conflict.

Recommended workflow:

1. `cad bundle import --dry-run`
2. inspect conflicts
3. manually reconcile (decide which entry is authoritative)
4. re-run import without `--dry-run`

---

## 8) Iteration invariants constrain how you record work

Iteration records enforce:

- “at most one `in_progress` record”.

Edge case:

- starting an iteration while one is already `in_progress` will fail validation.

Mitigation:

- close the previous iteration (`cad iter end ...`) before starting another.

---

## 9) Windows / sandbox execution may block spawned processes

In some restricted environments (including certain sandboxes), Node’s process spawning (`child_process.spawn`) is blocked.
That can break tools that rely on helper processes (Vite/esbuild, `tsx`, `vitest`).

Workaround for correctness checks:

- rely on `tsc` build and `node dist/cli.js check` for validation,
- run tests in CI or a normal local environment.

See `docs/REPRODUCIBILITY.md` and `docs/TROUBLESHOOTING.md`.

---

## 10) Store snapshot caching: git-tree vs stat fingerprints

Some read-heavy commands use `loadStoreSnapshot()` (runtime store cache) to avoid re-parsing all stores on every run.

Fingerprint strategy (effective behavior):

- `CAD_FINGERPRINT_STRATEGY=auto` (default)
  - uses **git-tree** keys when:
    - git is available, and
    - the working tree is **clean** (`git status --porcelain` is empty).
  - otherwise falls back to **stat** fingerprints (path + size + mtime).
- `CAD_FINGERPRINT_STRATEGY=git-tree`
  - attempts git-tree, but still falls back to stat if git is unavailable or the tree is not clean.
- `CAD_FINGERPRINT_STRATEGY=stat`
  - always uses stat fingerprints.

Dirty transitions / head changes:

- When a cached snapshot was built with **git-tree** keys and the repo becomes dirty, ContextOS will try to incrementally refresh only changed paths using `git status --porcelain` (best-effort; falls back to full refresh on failure).
- When a cached snapshot was built with **git-tree** keys and HEAD changes on a clean repo, ContextOS will try to refresh only changed paths using `git diff --name-only <old> <new> -- <store roots>` (best-effort).

Practical implication:

- Untracked files count as "dirty" for git-tree strategy. If you generate large synthetic stores inside a larger repo without committing them, you will likely get stat fingerprints and skip git-tree transition measurements.

Cache write policy:

- `CAD_CACHE_POLICY=read-only` prevents writing `.cad/cache/**` artifacts.
  - Read workflows still work (fall back to in-memory computation when needed).
  - Explicit cache-warming / cache-clearing commands may error because they require writes/deletes.

---

## Quick diagnosis table (Added)

```text
Symptom / error string                           Likely cause                           First fix to try
---------------------------------------------------------------------------------------------------------------
"Heading not found" / "Code fence not found"     Registry anchor edited                  Restore heading/marker; validate
"Context index up-to-date" FAIL                  Context/index.md drift                  Run `cad ctx index`
"Iteration index up-to-date" FAIL                Iterations/index.md drift               Run `cad iter index`
"YAML parse error" in Context/units              Markdown/prose added to YAML-only file  Remove prose; use YAML comments
"spawn EPERM" running vitest/tsx                 Restricted sandbox                      Use dist/cli.js + CI for tests
```

This table is intentionally “first action only”. For deeper remediation steps, see `docs/TROUBLESHOOTING.md`.
