---
doc_id: DOC-TRACEABILITY-MATRIX
owner: ContextOS Maintainers
audience:
  - researcher
  - engineer
  - stakeholder
status: active
last_verified: 2026-02-10
review_cycle_days: 30
source_of_truth: hybrid
depends_on:
  - docs/traceability/theory-to-cad-map.yml
  - docs/traceability/research-metrics-to-observables.yml
---

# Traceability Matrix

This matrix is generated from traceability mapping YAML files.

## Generated Traceability Tables

<!-- BEGIN GENERATED:traceability-matrix -->
Theory mappings: **10 entries**. Research metric mappings: **6 entries**.

## Concept-to-Operation Mapping

| Concept | Research References | CLI Operations | Code/Schema/Test/Governance Links |
| --- | --- | --- | --- |
| Context as compressed decision-shaping memory | `agent-cognition-research/core-concepts/context_fundamentals.md`<br>`docs/THEORY_OVERVIEW.md` | `cad ctx add`<br>`cad ctx validate`<br>`cad ctx package` | code: `src/context-engine/contextStore.ts`<br>code: `src/context-engine/retrieval.ts`<br>schema: `src/context-engine/contextUnitSchema.ts`<br>schema: `schemas/context-unit.schema.json`<br>test: `test/contextStore.test.ts`<br>test: `test/contextPackage.test.ts`<br>gov: `docs/SCHEMA_REFERENCE.md`<br>gov: `docs/REPRODUCIBILITY.md` |
| Goals as control signals | `agent-cognition-research/core-concepts/goal_system.md`<br>`docs/THEORY_OVERVIEW.md` | `cad goal validate`<br>`cad ctx package --goal GOAL-001` | code: `src/goal-tracker/goalStore.ts`<br>code: `src/context-engine/retrieval.ts`<br>schema: `src/goal-tracker/goalSchema.ts`<br>test: `test/goalStore.test.ts`<br>test: `test/contextPackage.test.ts`<br>gov: `docs/THEORY_TO_PRACTICE.md` |
| Invariants as non-negotiable constraints | `agent-cognition-research/registries/invariants_registry.md`<br>`docs/THEORY_TO_PRACTICE.md` | `cad inv check`<br>`cad check` | code: `src/invariant-guardian/invariantStore.ts`<br>code: `src/cli/invariantCommands.ts`<br>schema: `src/invariant-guardian/invariantSchema.ts`<br>test: `test/invariantStore.test.ts`<br>test: `test/invariantCheckCache.test.ts`<br>gov: `docs/CI_CD.md`<br>gov: `docs/RELEASE.md` |
| Iterative memory continuity | `agent-cognition-research/protocols/iterative_memory.md`<br>`docs/THEORY_OVERVIEW.md` | `cad iter start`<br>`cad iter end`<br>`cad iter index` | code: `src/iteration-memory/iterationStore.ts`<br>code: `src/iteration-memory/indexRenderer.ts`<br>schema: `src/iteration-memory/iterationSchema.ts`<br>test: `test/iterationStore.test.ts`<br>gov: `docs/EXPERIMENTS.md`<br>gov: `docs/REPRODUCIBILITY.md` |
| Deterministic semantic retrieval | `agent-cognition-research/research/context_storage_and_retrieval.md`<br>`docs/THEORY_TO_PRACTICE.md` | `cad ctx semsearch`<br>`cad ctx eval`<br>`cad ctx tune` | code: `src/context-engine/semanticSearch.ts`<br>code: `src/context-engine/evaluation.ts`<br>code: `src/context-engine/retrievalTuning.ts`<br>schema: `src/context-engine/evalSchema.ts`<br>schema: `src/context-engine/retrievalProfileSchema.ts`<br>test: `test/semanticSearch.test.ts`<br>test: `test/retrievalEvaluation.test.ts`<br>test: `test/retrievalTuning.test.ts`<br>gov: `docs/eval/README.md`<br>gov: `docs/BENCHMARKING.md` |
| Semi-automatic proactive context capture | `agent-cognition-research/protocols/context_capture_protocol.md`<br>`docs/ROADMAP.md` | `cad ctx suggest`<br>`cad ctx suggest apply`<br>`cad ctx doctor` | code: `src/context-engine/changeSignals.ts`<br>code: `src/context-engine/contextSuggestion.ts`<br>code: `src/context-engine/contextDoctor.ts`<br>schema: `src/context-engine/contextSuggestionSchema.ts`<br>schema: `schemas/context-suggestion.schema.json`<br>test: `test/contextSuggestion.test.ts`<br>test: `test/contextDoctor.test.ts`<br>gov: `docs/CLI_REFERENCE.md`<br>gov: `docs/SCHEMA_REFERENCE.md` |
| Feedback-aware retrieval adaptation | `agent-cognition-research/research/context_storage_and_retrieval.md`<br>`docs/ROADMAP.md` | `cad ctx feedback add`<br>`cad ctx tune --feedback-file .cad/feedback/events.jsonl` | code: `src/runtime/feedbackStore.ts`<br>code: `src/context-engine/retrievalTuning.ts`<br>schema: `src/runtime/feedbackStore.ts`<br>schema: `src/context-engine/retrievalProfileSchema.ts`<br>test: `test/feedbackStore.test.ts`<br>test: `test/retrievalTuning.test.ts`<br>gov: `docs/API_REFERENCE.md`<br>gov: `docs/QUALITY_REVIEW.md` |
| Thin-wrapper IDE integration | `agent-cognition-research/protocols/agent_protocols.md`<br>`docs/VSCODE_EXTENSION.md` | `cad check`<br>`cad ctx package`<br>`cad ctx suggest` | code: `context-ide/vscode/src/extension.ts`<br>code: `context-ide/vscode/src/cliInterop.ts`<br>schema: `schemas/doc-metadata.schema.json`<br>test: `test/vscodeCliInterop.test.ts`<br>test: `test/cliIntegrationProfiles.test.ts`<br>gov: `docs/ARCHITECTURE.md`<br>gov: `docs/DEPLOYMENT.md` |
| Local-first bundle handoff | `agent-cognition-research/protocols/agent_protocols.md`<br>`docs/THEORY_TO_PRACTICE.md` | `cad bundle export`<br>`cad bundle import --dry-run` | code: `src/bundle/bundleSchema.ts`<br>code: `src/cli/bundleCommands.ts`<br>schema: `src/bundle/bundleSchema.ts`<br>test: `test/docsExamples.test.ts`<br>gov: `docs/DEPLOYMENT.md`<br>gov: `docs/CI_CD.md` |
| Documentation governance as executable control | `docs/QUALITY_REVIEW.md`<br>`docs/ROADMAP.md` | `npm run docs:generate`<br>`npm run docs:check`<br>`npm run docs:report` | code: `scripts/docs/check-all.mjs`<br>code: `scripts/docs/generate-all.mjs`<br>code: `scripts/docs/report-baseline.mjs`<br>schema: `schemas/doc-metadata.schema.json`<br>schema: `schemas/doc-traceability.schema.json`<br>test: `test/docsLinkIntegrity.test.ts`<br>test: `test/docsTraceability.test.ts`<br>test: `test/docsGenerationDeterminism.test.ts`<br>gov: `docs/DOCS_STANDARDS.md`<br>gov: `docs/DOCS_GOVERNANCE.md` |

## Research Metrics to Observable Controls

| Research Metric | Research Sources | Operational Observables |
| --- | --- | --- |
| retrieval_recall_at_10 | `agent-cognition-research/research/context_storage_and_retrieval.md`<br>`agent-cognition-research/research/research_agenda.md` | cmd: `cad ctx eval --suite docs/eval/suites/retrieval-core.yml --mode package --top-k 10`<br>cmd: `cad ctx eval --suite docs/eval/suites/retrieval-solo-workflows.yml --mode package --top-k 10`<br>artifact: `docs/eval/latest/retrieval-report.json`<br>artifact: `docs/eval/latest/retrieval-report.solo.json`<br>artifact: `docs/eval/baselines/retrieval-baseline.json`<br>artifact: `docs/eval/baselines/retrieval-solo-baseline.json`<br>test: `test/retrievalEvaluation.test.ts`<br>test: `test/retrievalRegressionScript.test.ts`<br>ci: `npm run ctx:eval`<br>ci: `npm run eval:compare`<br>ci: `npm run ctx:eval:solo`<br>ci: `npm run retrieval:regression:solo` |
| retrieval_mrr_at_10 | `agent-cognition-research/research/research_agenda.md`<br>`docs/ROADMAP.md` | cmd: `cad ctx eval --mode both --top-k 10`<br>cmd: `cad ctx tune --suite docs/eval/suites/retrieval-core.yml`<br>artifact: `docs/eval/latest/retrieval-report.json`<br>artifact: `docs/eval/latest/retrieval-tune.json`<br>test: `test/retrievalEvaluation.test.ts`<br>test: `test/retrievalTuning.test.ts`<br>ci: `npm run ctx:tune` |
| semsearch_recall | `agent-cognition-research/research/context_storage_and_retrieval.md`<br>`docs/THEORY_OVERVIEW.md` | cmd: `cad ctx semsearch "goal alignment" --limit 10`<br>cmd: `cad ctx eval --mode semsearch --top-k 10`<br>artifact: `docs/eval/latest/retrieval-report.json`<br>artifact: `docs/eval/latest/retrieval-report.solo.json`<br>test: `test/semanticSearch.test.ts`<br>test: `test/retrievalEvaluation.test.ts`<br>ci: `npm run ctx:eval`<br>ci: `npm run ctx:eval:solo` |
| context_review_staleness | `agent-cognition-research/research/context_value_and_decay.md`<br>`docs/EXPERIMENTS.md` | cmd: `cad metrics --json`<br>cmd: `cad ctx doctor --json`<br>artifact: `docs/experiment-logs/2026-02-07_baseline.md`<br>test: `test/metrics.test.ts`<br>test: `test/contextDoctor.test.ts`<br>ci: `node dist/cli.js check`<br>ci: `npm test` |
| docs_link_integrity | `docs/DOCS_STANDARDS.md`<br>`docs/DOCS_GOVERNANCE.md` | cmd: `npm run docs:check`<br>artifact: `docs/ops/docs-baseline-2026-02.json`<br>artifact: `docs/ops/docs-health.md`<br>test: `test/docsLinkIntegrity.test.ts`<br>ci: `node scripts/docs/check-all.mjs --phase sprint-a` |
| traceability_coverage | `docs/THEORY_TO_PRACTICE.md`<br>`docs/DOCS_GOVERNANCE.md` | cmd: `node scripts/docs/check-traceability-coverage.mjs --threshold 0.95`<br>cmd: `npm run docs:generate`<br>artifact: `docs/traceability/TRACEABILITY_MATRIX.md`<br>artifact: `docs/traceability/theory-to-cad-map.yml`<br>artifact: `docs/traceability/research-metrics-to-observables.yml`<br>test: `test/docsTraceability.test.ts`<br>test: `test/docsGenerationDeterminism.test.ts`<br>ci: `node scripts/docs/check-generated-drift.mjs` |
<!-- END GENERATED:traceability-matrix -->
