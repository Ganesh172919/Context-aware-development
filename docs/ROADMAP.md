---
doc_id: DOC-ROADMAP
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

# Roadmap (Research + Product) — ContextOS

This roadmap is grounded in what exists today in this repository:

- local-first validated stores,
- CLI + SDK + VS Code scaffold,
- deterministic retrieval + hashed semantic search,
- metrics and bundle export/import.

The goal is to evolve this into a **high-value, reliable, scalable product** while remaining academically reproducible.

## Guiding principles

1. **Local-first by default**: no API keys required for core workflows.
2. **Schema-validated truth**: retrieval quality depends on store correctness.
3. **Human-auditable storage**: plain text remains the canonical representation.
4. **Thin integrations**: IDE/UI wrappers do not duplicate core logic.
5. **Reproducibility > novelty**: changes come with tests, logs, and measurable impact.

## Current baseline (what exists)

Product surface:

- `cad` CLI for context/goals/decisions/invariants/components/iterations/metrics/bundles.
- `cad check` quality gate for schema/index drift and registry consistency.
- `cad ctx package` for budgeted, layered context retrieval.
- `cad ctx semsearch` for deterministic hashed-vector similarity ranking.
- VS Code extension scaffold that shells out to `cad`.
- `cad-sdk` for programmatic integration.

Research surface:

- core concepts, protocols, and research agenda under `agent-cognition-research/`.

## Acceleration Track (2026 Q1-Q2)

Direction:

- solo AI coder workflows first,
- CLI + SDK as flagship surfaces,
- local-first strict data posture,
- semi-automatic context capture (explicit apply only).

Implemented in the current acceleration wave:

- proactive context suggestion pipeline:
  - `cad ctx suggest`, `cad ctx suggest list/apply/dismiss`,
  - persisted suggestion store under `.cad/suggestions/`.
- retrieval strategy expansion:
  - `cad ctx package --strategy legacy|hybrid-v2`,
  - `hybrid-v2` scoring with lexical rarity and related-proximity boosts.
- adaptive feedback loop:
  - `cad ctx feedback add/summary`,
  - append-only feedback store under `.cad/feedback/events.jsonl`,
  - feedback-aware `cad ctx tune --feedback-file ...`.
- context quality guardrails:
  - `cad ctx doctor`.
- adoption and reliability hardening:
  - `cad metrics` now includes task-session/productivity sections,
  - deterministic adoption fixtures under `docs/eval/fixtures/`,
  - `npm run adoption:check` threshold gate.
- iteration workflow integration:
  - `cad iter end --suggest-context`.
- extension UX additions:
  - ContextOS commands for suggestion generation/application and feedback capture.
- benchmark expansion:
  - `docs/eval/suites/retrieval-solo-workflows.yml`,
  - CI regression checks now cover both core and solo-workflow suites.

## Phase 1 — Open-source hardening (0–2 months)

### Deliverables

- Choose a license and add `LICENSE` file.
- Update `package.json` metadata (remove `private`, set real license ID, repo info).
- Add governance files (already started): contributing, code of conduct, security policy.
- Add formatting + linting + CI enforcement.
- Add coverage reporting and minimum thresholds.

Status:

- Completed in the production baseline (see `docs/CI_CD.md`, `docs/RELEASE.md`, and `CHANGELOG.md`).

### Validation strategy

- CI passes on a clean checkout using `npm ci`, `npm run build`, `node dist/cli.js check`, `npm test`.
- “Docs-as-tests”: ensure docs examples remain schema-valid (add a small test to parse `docs/examples/*`).

### Risks

- License choice affects downstream adoption; select deliberately.
- Tooling changes (formatting) can create large diffs; do in one isolated PR.

## Phase 2 — Retrieval quality and evaluation (2–6 months)

### Goals

- Make retrieval measurable and tunable without breaking determinism.

### Deliverables

- Add an evaluation harness:
  - define a small, curated set of tasks + expected context IDs (gold sets),
  - measure precision/recall for `cad ctx package` and `cad ctx semsearch`.
- Add ablation switches for retrieval layers and scoring weights (still deterministic).
- Add a “diagnostics” output mode:
  - show score breakdown per selected unit,
  - show why units were excluded (budget, deprecated, not eligible).

### Validation strategy

- Unit tests for new scoring features.
- Benchmark scripts for regression detection.

### Risks

- Overfitting to a small gold set; mitigate with multiple task families.

## Phase 3 — Scale and robustness (6–12 months)

### Goals

- Support larger stores, multi-repo use, and more demanding workflows.

### Deliverables

- Optional caching layer:
  - memoize parsed registries and context units across commands (e.g., in-process only).
- Optional “compiled index” artifact (generated, not canonical) for fast lookup:
  - e.g., `Context/index.json` derived from store.
- Improve bundle conflict reporting:
  - diff display for conflicts (stable normalized JSON diffs),
  - allow resolving conflicts via explicit strategy flags (keep local / keep incoming / manual).

### Validation strategy

- Add fixture repos with large synthetic stores for performance tests.
- Add fuzz tests for YAML parsing edge cases.

### Risks

- Caching introduces subtle staleness; keep caches opt-in or invalidated by mtime/hash.

## Phase 4 — Integrations and real-world usage (12+ months)

### Integrations

- Expand SDK ergonomics:
  - stable API surface,
  - typed outputs,
  - pluggable store roots.
- Support common agent runtimes:
  - adapters for popular agent frameworks (as separate packages to avoid core bloat).
- VS Code extension:
  - richer UI panels (context browser, goal view, invariant dashboard),
  - offline-first search UI,
  - minimal telemetry optional (explicit opt-in, documented).

### Product readiness

- SemVer releases with changelog.
- Migration tooling for schema evolution.
- Backward-compatible registry changes with deprecation windows.

## Research roadmap alignment

The research agenda already describes phases:

- foundation,
- baseline studies,
- intervention studies,
- integration studies,
- generalization.

To make the repo peer-review-ready:

- produce a public benchmark suite (tasks + evaluation protocol),
- publish artifact snapshots (bundles + metrics) for reproducibility,
- document negative results and constraints.

## Risk management

### Technical risks

- Registry drift (format changes breaking parsing).
  - Mitigation: `cad check` as gate + docs + tests for registry headings/fences.
- Scaling limits (parsing all files each run).
  - Mitigation: indexing/caching (derived artifacts) while keeping canonical text.

### Research risks

- Overgeneralization from narrow tasks.
  - Mitigation: multi-domain benchmarks and explicit limitations.

### Product risks

- Confusing “documentation vs cognition infrastructure” boundary.
  - Mitigation: keep explicit docs (`docs/`) separate from cognitive stores and protocols.

## Ethics and compliance

### Transparency

- Keep all decision-making artifacts in version control (goals, decisions, invariants).
- Publish evaluation methodology and datasets used for experiments (agent logs, task sets) when possible.

### Misuse considerations

Better agent memory can increase autonomy and capability. Mitigate by:

- emphasizing human oversight,
- documenting failure modes,
- keeping strong invariants and validation gates,
- avoiding stealth data collection (opt-in only).

### Open-source compliance

- License clarity (choose and document).
- Third-party dependency audit (document and monitor).
- Security reporting policy.

---

## Learning Notes (Added)

### How to use this roadmap (practical prioritization)

This roadmap is most useful when tied to:

- a goal (what success means),
- an iteration (what work was done),
- and evidence artifacts (eval reports, perf benchmarks, adoption checks).

If a roadmap item canâ€™t be measured, consider defining an observable first (metric, eval case, or gate).

### Turning a roadmap item into a concrete iteration

Template:

```text
Objective: <roadmap item phrased as an outcome>
Evidence: <which command produces proof?>
Risks: <what could regress?>
Stores updated: <goal/decision/invariant/context?>
```

Then record the iteration under `Iterations/units/` so future work doesnâ€™t restart from scratch.
