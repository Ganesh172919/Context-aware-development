# Changelog

All notable changes to this project will be documented in this file.

This project follows Semantic Versioning (SemVer). Until `1.0.0`, expect faster iteration and occasional breaking
changes as the CLI and SDK stabilize.

## [0.1.0] - 2026-02-07

Initial publish-ready baseline:

- `cad` CLI with file-backed stores, schema validation, and `cad check` correctness gate.
- `cad-sdk` exported as the package entrypoint with TypeScript declarations.
- Production packaging (`bin`, `exports`, `prepack`) and MIT license.
- Cross-platform CI (Win/macOS/Linux; Node 20/22) plus tag-based npm release automation.
