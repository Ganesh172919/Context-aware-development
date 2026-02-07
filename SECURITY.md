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
