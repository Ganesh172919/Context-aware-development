# Security Policy

ContextOS is currently a local-first CLI + file-backed store system. It is not a hosted service, and it does not process remote user input by default.

That said, security still matters:

- registry parsing should not allow unsafe execution,
- bundle import should be robust against malformed inputs,
- path handling must not enable unintended writes outside the workspace.

## Supported versions

This repository is in early MVP stage. Security fixes should be applied to the main branch.

## Reporting a vulnerability

If you believe you have found a security vulnerability:

1. Do not open a public issue with exploit details.
2. Provide a minimal reproduction and the affected version/commit.
3. Include the exact command(s) and input files involved.

Project maintainers should acknowledge reports and coordinate a fix and disclosure timeline.

---

## Threat model notes (Added)

Even though ContextOS is local-first, there are still realistic classes of security issues worth tracking.

### What inputs should be treated as untrusted?

- **Bundle imports** (`cad bundle import`): JSON from another machine/team.
- **Registry/context edits**: especially when copied from external sources (PR descriptions, issue templates).
- **Paths provided via CLI flags**: any `--file`, `--root`, `--out`, `--from` that could lead to unintended writes.

### Practical “what could go wrong?” examples

- **Path traversal / unintended writes**: `--out ../../somewhere` writing outside the project root.
- **Malformed YAML/Markdown causing crashes**: denial-of-service via huge documents or pathological structures.
- **Symlink surprises**: writing through symlinks into unexpected locations (varies by OS).
- **Code execution footguns**: accidental use of dynamic `eval`-like behavior in scripts (avoid entirely).

### Suggested security checks for contributors

If you touch parsing, file IO, or import/export:

```powershell
# Run the strict local gate (schemas + drift + cross-store invariants)
node dist/cli.js check

# Run the full test suite
npm test
```

If you add a new CLI option that accepts a path, include at least one test case that:

- rejects obviously unsafe paths (if the module enforces that),
- or demonstrates how the command behaves when given a path outside the workspace (documented behavior).

### Disclosure hygiene

When reporting, avoid including:

- real secrets/tokens,
- any private repository content that isnâ€™t already public,
- or full exploit payloads in public channels.
