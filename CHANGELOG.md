# Changelog

All notable changes to this project will be documented in this file.

This project follows Semantic Versioning (SemVer). Until `1.0.0`, expect faster iteration and occasional breaking
changes as the CLI and SDK stabilize.

## [0.3.0] - 2026-02-10

Research-focused local feature expansion (non-breaking additions):

- Added retrieval profiles:
  - schema and helpers in `src/context-engine/retrievalProfileSchema.ts`,
  - reference profile document `docs/eval/profiles/retrieval-profiles.yml`,
  - profile-aware CLI flags for `ctx package`, `ctx semsearch`, and `ctx eval`.
- Added deterministic profile tuning command and engine:
  - `cad ctx tune`,
  - `src/context-engine/retrievalTuning.ts`,
  - machine-readable `recommended_profile` and `recommended_profile_yaml` output.
- Extended retrieval evaluation report (`cad ctx eval`) with:
  - per-tag macro metrics,
  - zero-hit case lists,
  - ranked hardest cases.
- Added cross-process store snapshot cache:
  - `src/runtime/storeCache.ts`,
  - cache artifact path `.cad/cache/store-snapshot.json`,
  - fingerprint invalidation by relative path + size + `mtimeMs`.
- Refactored invariant check flow:
  - single-pass store loading and validation via `collectInvariantCheckResults`,
  - cache-aware execution path,
  - unchanged command surface (`cad check`, `cad inv check`).
- Added local benchmark command group:
  - `cad perf bench`,
  - benchmark scripts and CI gating via `npm run perf:bench`.
- Expanded SDK exports:
  - `evaluateRetrievalSuite`,
  - `tuneRetrievalProfile`,
  - retrieval eval/tuning/profile types.
- Expanded VS Code extension commands:
  - Run Retrieval Eval,
  - Run Retrieval Tune,
  - Compare Retrieval Report,
  - Run Local Performance Bench,
  - Build Context Package (Profile-Aware).
- Added/expanded tests for:
  - profile schema parsing,
  - tuning determinism and tie-break behavior,
  - eval report extended fields,
  - store cache hit/invalidation/corruption fallback,
  - invariant-check cache parity,
  - profile/perf CLI integration.

## [0.2.0] - 2026-02-09

Retrieval quality track (non-breaking additions):

- Added `cad ctx eval` with deterministic `precision@k`, `recall@k`, and `MRR@k` reporting for `ctx package` and `ctx semsearch`.
- Added retrieval eval suite schema (`src/context-engine/evalSchema.ts`, `schemas/retrieval-eval-suite.schema.json`).
- Added canonical benchmark suite (`docs/eval/suites/retrieval-core.yml`) and baseline report (`docs/eval/baselines/retrieval-baseline.json`).
- Added additive `cad ctx package` weight flags:
  - `--w-core-type`, `--w-core-applies`, `--w-goal`, `--w-component`, `--w-task-token`, `--w-related`
- Added `--diagnostics` for:
  - `cad ctx package` (score breakdown + exclusion reasons),
  - `cad ctx semsearch` (query token count, dims, raw ranking score).
- Extended `ContextProvider` SDK options with `retrievalWeights` and `diagnostics`.
- Added retrieval regression checker script (`scripts/check-retrieval-regression.mjs`) and CI gate wiring.
- Expanded tests for evaluation schema/harness, diagnostics, and regression script behavior.

## [0.1.0] - 2026-02-07

Initial publish-ready baseline:

- `cad` CLI with file-backed stores, schema validation, and `cad check` correctness gate.
- `cad-sdk` exported as the package entrypoint with TypeScript declarations.
- Production packaging (`bin`, `exports`, `prepack`) and MIT license.
- Cross-platform CI (Win/macOS/Linux; Node 20/22) plus tag-based npm release automation.
