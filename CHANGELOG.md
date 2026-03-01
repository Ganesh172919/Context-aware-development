# Changelog

All notable changes to this project will be documented in this file.

This project follows Semantic Versioning (SemVer). Until `1.0.0`, expect faster iteration and occasional breaking
changes as the CLI and SDK stabilize.

## [Unreleased]

- Review-first local agent (safety default):
  - `cad agent local run` now defaults to staged execution and **does not apply** changes to the project root.
  - Root mutation requires explicit apply (`cad agent local apply` or `cad agent local run --apply`).
  - New local subcommands: `artifact`, `diff`, `apply`, `eval`, `replay`.
  - Added deterministic smoke suite: `docs/eval/suites/agent-local-smoke.yml`.
- Hybrid embeddings (opt-in, cacheable):
  - `cad ctx semsearch` supports `--backend hashed|embedding|hybrid` with `--embed-provider/--embed-model`.
  - New embedding cache command: `cad ctx embed warm` (respects `CAD_CACHE_POLICY`).
- Runner safety defaults:
  - `cad runner init` now defaults `apply_patch_to_root=false` (opt-in via `--apply`; replaces `--no-apply`).
  - Runner evidence artifacts include a policy record (mode, write allowlist, signature policy, apply-to-root settings/result).
- VS Code extension:
  - Added local run review workflow commands: Run Local Agent (Staged), List Local Runs, Show Run Diff, Apply Run Patch.

## [0.5.0] - 2026-02-11

Adoption and reliability hardening (non-breaking additive changes):

- Added adoption and reliability hardening surfaces for the v0.5 cycle:
  - `cad metrics` now supports `--sessions-dir`, `--analytics-file`, and `--feedback-file`.
  - `cad metrics --json` now emits additive `task_sessions` and `productivity` sections.
  - Added adoption signal gate script: `scripts/ops/check-adoption-signals.mjs`.
  - Added npm command: `npm run adoption:check`.
  - Added deterministic adoption fixtures under `docs/eval/fixtures/`.
  - Added committed iteration records under `Iterations/units/` and regenerated `Iterations/index.md`.
- Governance hardening:
  - CI docs gate moved from Sprint-A advisory to Sprint-B blocking (`npm run docs:verify`).
  - CI now runs `npm run adoption:check` on Ubuntu Node 22.

Release evidence snapshot (from local gates on 2026-02-11):

- Adoption signals:
  - completed iterations: `3`
  - retrieval feedback events: `10`
  - task sessions: `3`
  - task completion rate: `0.666667`
- Retrieval package recall@10:
  - core: `0.977273`
  - solo-workflows: `0.925000`
  - productivity: `0.843750`
- Docs verify (Sprint-B): `frontmatter findings = 0`

Evidence block (required template):

- adoption.iterations_total: `3`
- adoption.feedback_events: `10`
- adoption.task_sessions_total: `3`
- adoption.task_completion_rate: `0.666667`
- retrieval.core.package_recall_at_k: `0.977273`
- retrieval.solo.package_recall_at_k: `0.925000`
- retrieval.productivity.package_recall_at_k: `0.843750`
- retrieval.failure_modes.package_recall_at_k: `n/a`
- docs.frontmatter_findings: `0`
- pack.verify: `pass`

## [0.4.0] - 2026-02-11

Acceleration-track additions (solo-workflow + retrieval intelligence):

- Added proactive context suggestion pipeline and store:
  - `src/context-engine/changeSignals.ts`
  - `src/context-engine/contextSuggestion.ts`
  - `src/context-engine/contextSuggestionSchema.ts`
  - JSON Schema artifact `schemas/context-suggestion.schema.json`
  - CLI commands: `cad ctx suggest`, `cad ctx suggest list/apply/dismiss`
- Added retrieval strategy expansion:
  - `buildContextPackage` now supports `strategy: legacy|hybrid-v2|adaptive-v1`
  - `hybrid-v2` scoring uses lexical rarity and related-proximity boosts
  - profile schema supports `package.strategy`, `package.hybrid_v2.*`, and tune objective schema (`macro|worst_suite_recall`)
  - `cad ctx package` adds `--strategy`, `--hybrid-lexical-rarity`, `--hybrid-related-proximity`
  - default package retrieval now uses tuned settings (`hybrid-v2`, budget `6000`, tuned weights) while preserving legacy compatibility via explicit `legacy` strategy/profile
  - retrieval scoring now includes deterministic token canonicalization, phrase-aware boosts, and generic-core down-weighting when stronger anchors exist
- Added retrieval feedback loop:
  - runtime store `src/runtime/feedbackStore.ts` (`.cad/feedback/events.jsonl`)
  - CLI commands: `cad ctx feedback add`, `cad ctx feedback summary`
  - `cad ctx tune` now supports `--feedback-file` and feedback-aware ranking metadata
- Added context quality guardrails:
  - `src/context-engine/contextDoctor.ts`
  - CLI command: `cad ctx doctor`
- Added iteration and extension integration:
  - `cad iter end --suggest-context`
  - VS Code commands: generate/apply suggestion and record retrieval feedback
- Expanded benchmarking/evaluation assets:
  - new suite `docs/eval/suites/retrieval-solo-workflows.yml` (40 cases)
  - CI/release workflows now run all-suite eval + per-suite package recall gates (`>= 0.80`)
  - `cad ctx tune` now supports multi-suite optimization with worst-suite recall objective and per-suite scorecards
  - perf bench now includes `ctx_package_hybrid_v2`
- Expanded SDK surface:
  - `ContextProvider.suggestContext()`
  - `ContextProvider.applySuggestion()`
  - `ContextProvider.recordRetrievalFeedback()`
  - `ContextProvider.runContextDoctor()`
  - new re-exports for suggestion/feedback/doctor helpers and types

Migration notes:

- Default package retrieval behavior now favors tuned high-recall settings (`hybrid-v2`, higher package budget, tuned weights).
- To preserve historical behavior envelopes, use explicit legacy compatibility:
  - `cad ctx package --strategy legacy ...`
  - `cad ctx package --profile legacy-default ...`
- `cad ctx tune` now supports multi-suite tuning and explicit objective control:
  - `cad ctx tune --suite <core> <solo> <productivity> --objective worst_suite_recall ...`
- Retrieval regression checks now support minimum-threshold gating:
  - `--min-package-recall <n>`
  - `--min-semsearch-recall <n>`

Release evidence snapshot (from `npm run retrieval:gate:recall` on 2026-02-11):

- Core package recall@10: `0.977273`
- Solo-workflows package recall@10: `0.925000`
- Productivity package recall@10: `0.843750`
- All suites meet release gate threshold `>= 0.80`.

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

---

## How to use and update this changelog (Added)

### Reading releases (what to look for)

When scanning a release entry, treat these as the “high-signal” parts:

- **Behavior changes**: new CLI flags, schema changes, default strategy changes (e.g., retrieval strategy defaults).
- **Governance/gates**: anything that changes what CI blocks (docs gates, eval regression gates, perf assertions).
- **Migration notes**: anything that could break existing scripts or stored data.
- **Evidence snapshot**: the numbers/links that justify confidence (recall, adoption, docs findings).

### Writing a new release entry (minimal template)

When adding a new version section, keep it reproducible by including:

- what changed (user-visible),
- why it changed (intent/tradeoff),
- how it was validated (commands + artifacts),
- any migration steps (if applicable).

Recommended “verification commands” block:

```powershell
npm ci
npm run build
node dist/cli.js check
npm test
npm run docs:verify
```

### “Evidence block” tip

The evidence keys listed in v0.5+ entries are intentionally structured so they can be checked automatically.
If you add new evidence fields, consider updating the corresponding check script so “release confidence” stays mechanical,
not subjective.
