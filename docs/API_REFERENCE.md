---
doc_id: DOC-API-REFERENCE
owner: ContextOS Maintainers
audience:
  - engineer
  - maintainer
status: active
last_verified: 2026-03-21
review_cycle_days: 30
source_of_truth: hybrid
depends_on: []
---

# API Reference (cad-sdk)

The repository publishes a CLI-first SDK surface under `src/cad-sdk/` for programmatic integration of ContextOS workflows.

Build output:

- `dist/cad-sdk/index.js`

Source:

- `src/cad-sdk/index.ts`

Published entrypoint:

- `import { ... } from 'context-aware-development'`

## Contract status

Stable-by-default areas:

- `ContextProvider`
- `AgentRunner`
- `PluginRuntime`
- store APIs
- retrieval, tuning, and diagnostics APIs
- task-session, lease, cache, and bundle APIs

Experimental areas:

- `CadAgent`
- cognition graph exports
- planning exports

## Primary API: `ContextProvider`

Source: `src/cad-sdk/contextProvider.ts`

### Construction

```ts
import { ContextProvider } from 'context-aware-development';

const provider = new ContextProvider({
  projectRoot: process.cwd(),
  contextRootDir: 'Context',
  goalsRegistryPath: 'agent-cognition-research/registries/goals_registry.md'
});
```

`ContextProviderOptions`:

- `projectRoot?: string` (default: `process.cwd()`)
- `contextRootDir?: string` (default: `Context`, resolved relative to project root unless absolute)
- `goalsRegistryPath?: string` (default: `agent-cognition-research/registries/goals_registry.md`, resolved relative to project root unless absolute)
- `cache?: boolean` (default: `true`) enables persistent caches for SDK methods that support them
- `cachePolicy?: 'read-write'|'read-only'`
  - default: `CAD_CACHE_POLICY` env var, then `read-write`
  - `read-only` prevents writing `.cad/cache/**` artifacts (methods fall back to in-memory computation when needed)

### `buildPackage(options?)`

```ts
const pkg = await provider.buildPackage({
  task: 'goal alignment',
  goalIds: ['GOAL-001'],
  components: ['COMP-003'],
  layer: 3,
  budgetTokens: 1500,
  budgetChars: 6000,
  maxUnits: 20,
  strategy: 'hybrid-v2',
  hybridV2: {
    lexical_rarity_boost: 1.8,
    related_proximity_boost: 1.3
  },
  includeDeprecated: false,
  retrievalWeights: {
    task_token: 20,
    goal: 100
  },
  diagnostics: true
});
```

Returns a `ContextPackage` (same structure as `cad ctx package --json` output).

Behavior:

- if `goalIds` is omitted or empty, it uses all active goals from the goals registry.
- if `budgetTokens` and `budgetChars` are both provided, token budget is treated as the primary constraint and the char budget is derived for compatibility.
- `retrievalWeights` is additive and optional; omitted weights keep defaults.
- `strategy` supports `legacy|hybrid-v2|adaptive-v1|adaptive-v2` and defaults to `hybrid-v2`.
- legacy-compatible behavior remains available via explicit `strategy: 'legacy'` or the `legacy-default` profile.
- diagnostics are opt-in; when enabled, package units include score breakdown and exclusions.
- packages now expose additive `budget.tokens` metadata and `cache` metadata so SDK consumers can inspect token usage and cache reuse without scraping CLI output.

### `buildPackageText(options?)`

```ts
const text = await provider.buildPackageText({
  task: 'Add invariant check',
  format: 'summary'
});
```

`format`:

- `summary` (default): prints task/goals/components/budget and a bullet list of selected units
- `ids`: newline-separated CTX IDs
- `yaml`: concatenated YAML docs, each preceded by `---`

### `profileLocalRun(options)`

Builds the same context package used by the local agent, then returns a preflight `AgentRunTrace` with token, cost, cache, and optimization guidance.

```ts
const trace = await provider.profileLocalRun({
  task: 'Reduce agent token waste in repository-wide bugfix runs',
  provider: 'mock',
  modelPreference: 'cost',
  budgetTokens: 1400,
  budgetUsd: 0.02,
  maxUnits: 16
});
```

Key options:

- all `buildPackage()` options, including `budgetTokens`, `budgetChars`, `maxUnits`, and retrieval strategy settings
- `provider?: 'openai'|'anthropic'|'gemini'|'ollama'|'mock'`
- `model?: string`
- `modelPreference?: 'balanced'|'quality'|'cost'`
- `budgetUsd?: number`
- `validation?: string[]`

Returns an `AgentRunTrace` with additive sections for:

- `token_budget`
- `token_usage`
- `cost_estimate`
- `cache_effectiveness`
- `waste_drivers`
- `optimization`

### `getRunTrace(runId)`

Reads `.cad/runs/<runId>/trace.json` and returns the stored `AgentRunTrace`, or `null` when the run does not have a trace artifact.

```ts
const trace = await provider.getRunTrace(runId);
```

### `getOptimizationReport(runId)`

Reads `.cad/runs/<runId>/optimization.json` and returns the stored `AgentOptimizationReport`, or `null` when the run does not have an optimization artifact.

```ts
const report = await provider.getOptimizationReport(runId);
```

### `suggestContext(options?)`

Generates proactive context suggestions from git-derived change signals and stores them locally.

Key options:

- `fromDiff?: boolean`
- `since?: string`
- `components?: string[]`
- `suggestionsDir?: string`

Returns `ContextSuggestionBatch`.

### `applySuggestion(id, options?)`

Applies a stored suggestion by creating a context unit in the target context store.

Returns the applied `ContextUnit`.

### `recordRetrievalFeedback(input, options?)`

Appends a retrieval feedback event to local JSONL storage for tuning/analytics.

Returns `RetrievalFeedbackEvent`.

### `runContextDoctor(options?)`

Runs context quality diagnostics and returns `ContextDoctorReport`.

### `warmContextCaches(options?)`

Warms persistent retrieval/search caches for the current store fingerprint.

Always warms the retrieval corpus cache; optionally warms:

- compiled context index cache (`index: true`)
- semsearch embedding cache (`embeddings: true`, with `dims`)

```ts
await provider.warmContextCaches({ index: true, embeddings: true, dims: 512 });
```

### `getContextCacheStatus(options?)`

Returns cache hit/miss status for retrieval corpus, compiled index, and semsearch caches.

```ts
const status = await provider.getContextCacheStatus({ dims: 512 });
```

### `clearContextCaches()`

Deletes all context-cache artifacts for the current fingerprint key under `.cad/cache/context`.

### `runGoalDoctor(options?)`

Runs goal<->context drift diagnostics and returns a `GoalDoctorReport`.

```ts
const report = await provider.runGoalDoctor({ includeDeprecatedContext: false });
```

## Re-exported APIs (stable-by-convention)

From `src/cad-sdk/index.ts`:

- Stores:
  - `ContextStore`
  - `GoalStore`
  - `DecisionHistoryStore`
  - `InvariantStore`
  - `ComponentStore`
  - `IterationStore`
- Retrieval/search:
  - `buildContextPackage`
  - `buildAgentRunTrace`
  - `DEFAULT_RETRIEVAL_WEIGHTS`
  - `generateContextSuggestionBatch`
  - `applyContextSuggestion`
  - `dismissContextSuggestion`
  - `listContextSuggestions`
  - `semanticSearchContextUnits`
  - `evaluateRetrievalSuite`
  - `tuneRetrievalProfile`
  - `recordRetrievalFeedback`
  - `readRetrievalFeedbackEvents`
  - `computeFeedbackAggregateMetrics`
  - `runContextDoctor`
  - `formatContextUnitAsYaml`
- Retrieval types:
  - `BuildContextPackageOptions`
  - `ContextPackage`
  - `ContextPackageBudget`
  - `ContextPackageTokenBudget`
  - `ContextPackageCacheUsage`
  - `ContextPackageExplanation`
  - `ContextPackageExplanationUnit`
  - `ContextPackageUnit`
  - `ContextPackageDiagnostics`
  - `ContextPackageExclusion`
  - `ContextPackageScoreContribution`
  - `RetrievalStrategy`
  - `HybridV2Settings`
  - `RetrievalWeights`
- Agent efficiency + local run intelligence:
  - `AgentRunTrace`
  - `AgentBudgetSummary`
  - `AgentTokenUsageSummary`
  - `AgentCostBreakdown`
  - `AgentCacheEffectiveness`
  - `AgentWasteDriver`
  - `AgentOptimizationRecommendation`
  - `AgentOptimizationReport`
- ContextProvider option types:
  - `BuildPackageOptions`
  - `BuildPackageTextOptions`
  - `ProfileLocalRunOptions`
- Retrieval evaluation/tuning types:
  - `EvaluateRetrievalSuiteOptions`
  - `RetrievalEvalMode`
  - `RetrievalEvalReport`
  - `RetrievalEvalMethodReport`
  - `RetrievalEvalCaseReport`
  - `RetrievalEvalCaseMetrics`
  - `RetrievalEvalTagMacro`
  - `RetrievalEvalHardestCase`
  - `TuneRetrievalProfileOptions`
  - `RetrievalTuneObjective`
  - `RetrievalTuneResult`
  - `RetrievalTuneCandidateResult`
- Retrieval profile types:
  - `RetrievalProfile`
  - `RetrievalProfileHybridV2`
  - `RetrievalProfilePackage`
  - `RetrievalProfileSemsearch`
  - `RetrievalProfilesDocument`
- Suggestion types:
  - `ContextSuggestion`
  - `ContextSuggestionBatch`
  - `ContextSuggestionReason`
  - `ContextSuggestionStatus`
- Feedback types:
  - `RetrievalFeedbackEvent`
  - `RetrievalFeedbackInput`
  - `FeedbackAggregateMetrics`
- Doctor types:
  - `ContextDoctorFinding`
  - `ContextDoctorReport`
  - `ContextDoctorSeverity`
  - `ContextDoctorCategory`
- Analytics:
  - `computeMetricsSummary`
- Bundles:
  - `CadBundleSchema`
  - `stableStringify`

## Retrieval Profiles

Profile schema source:

- `src/context-engine/retrievalProfileSchema.ts`

The profile document format mirrors CLI usage (`cad ctx package --profile`, `cad ctx eval --package-profile`, `cad ctx tune`):

```yaml
version: 1
profiles:
  - name: default
    package:
      layer: 3
      budget_chars: 6000
      max_units: 20
      strategy: hybrid-v2
      hybrid_v2:
        lexical_rarity_boost: 1.8
        related_proximity_boost: 1.3
      weights:
        core_type: 90
        core_applies: 50
        goal: 95
        component: 70
        task_token: 30
        related: 30
    semsearch:
      limit: 10
      dims: 512
```

Reference profile file:

- `docs/eval/profiles/retrieval-profiles.yml`

## Retrieval Tuning API

`tuneRetrievalProfile(options)` evaluates candidate profiles and returns:

- ranked candidate metrics,
- the selected best profile,
- multi-suite scorecards when `suites` are provided,
- objective metadata (`macro` or `worst_suite_recall`) and per-candidate worst-suite recall details,
- optional feedback alignment metrics when `feedbackEvents` are provided,
- a machine-readable `recommended_profile` object,
- `recommended_profile_yaml` for direct profile file updates.

## Non-breaking policy for retrieval additions

Retrieval tuning and diagnostics were added as opt-in fields/flags:

- default retrieval behavior now uses tuned high-recall defaults (`hybrid-v2`, higher package budget, tuned weights),
- explicit legacy behavior remains available via `strategy: 'legacy'` and `legacy-default` profile selection,
- existing output format remains unchanged unless diagnostics is explicitly enabled.

## API stability policy (current reality)

The SDK is early-stage (pre-`1.0.0`). SemVer is used, but breaking changes may still occur before `1.0.0`.

Guidance:

- Pin exact versions in production consumers.
- Track changes in `CHANGELOG.md`.

## Generated SDK Export Table

<!-- BEGIN GENERATED:sdk-export-table -->

Export snapshot from `src/cad-sdk/index.ts`: **85 value exports**, **153 type exports**.

| Kind  | Exported Symbol                     | Source Module                                  | Alias                     |
| ----- | ----------------------------------- | ---------------------------------------------- | ------------------------- |
| type  | `AcceptanceFeedbackEvent`           | `../cognition/acceptanceModel.js`              | -                         |
| type  | `AcceptanceModel`                   | `../cognition/acceptanceModel.js`              | -                         |
| type  | `AcceptanceModelPosterior`          | `../cognition/acceptanceModel.js`              | -                         |
| type  | `AcceptanceModelUnit`               | `../cognition/acceptanceModel.js`              | -                         |
| type  | `AcceptanceScore`                   | `../cognition/acceptanceModel.js`              | -                         |
| type  | `AdaptiveTaskFamily`                | `../context-engine/retrieval.js`               | -                         |
| type  | `AdaptiveV1Diagnostics`             | `../context-engine/retrieval.js`               | -                         |
| type  | `AdaptiveV2Diagnostics`             | `../context-engine/retrieval.js`               | -                         |
| type  | `AgentBudgetSummary`                | `../agent/efficiency/index.js`                 | -                         |
| type  | `AgentCacheEffectiveness`           | `../agent/efficiency/index.js`                 | -                         |
| type  | `AgentCostBreakdown`                | `../agent/efficiency/index.js`                 | -                         |
| type  | `AgentOptimizationRecommendation`   | `../agent/efficiency/index.js`                 | -                         |
| type  | `AgentOptimizationReport`           | `../agent/efficiency/index.js`                 | -                         |
| type  | `AgentProviderCacheHint`            | `../agent/efficiency/index.js`                 | -                         |
| type  | `AgentRunnerOptions`                | `./agentRunner.js`                             | -                         |
| type  | `AgentRunResult`                    | `./agentRunner.js`                             | -                         |
| type  | `AgentRunTrace`                     | `../agent/efficiency/index.js`                 | -                         |
| type  | `AgentSession`                      | `../telemetry/agentSession.js`                 | -                         |
| type  | `AgentSessionArtifact`              | `../telemetry/agentSession.js`                 | -                         |
| type  | `AgentSessionSourceType`            | `../telemetry/agentSession.js`                 | -                         |
| type  | `AgentSessionStatus`                | `../telemetry/agentSession.js`                 | -                         |
| type  | `AgentSessionTokenUsage`            | `../telemetry/agentSession.js`                 | -                         |
| type  | `AgentTokenUsageSummary`            | `../agent/efficiency/index.js`                 | -                         |
| type  | `AgentWasteDriver`                  | `../agent/efficiency/index.js`                 | -                         |
| type  | `ApplySuggestionOptions`            | `./contextProvider.js`                         | -                         |
| type  | `BuildCognitionGraphInput`          | `../cognition/graph.js`                        | -                         |
| type  | `BuildContextPackageOptions`        | `../context-engine/retrieval.js`               | -                         |
| type  | `BuildPackageOptions`               | `./contextProvider.js`                         | -                         |
| type  | `BuildPackageTextOptions`           | `./contextProvider.js`                         | -                         |
| type  | `BundleConflictEntry`               | `../bundle/bundleDiff.js`                      | -                         |
| type  | `BundleConflictReport`              | `../bundle/bundleDiff.js`                      | -                         |
| type  | `BundleConflictStrategy`            | `../bundle/bundleDiff.js`                      | -                         |
| type  | `BundleFieldDiff`                   | `../bundle/bundleDiff.js`                      | -                         |
| type  | `BundleStoreName`                   | `../bundle/bundleDiff.js`                      | -                         |
| type  | `CadAgentRunOptions`                | `../agent/agentFacade.js`                      | -                         |
| type  | `CadBundle`                         | `../bundle/bundleSchema.js`                    | -                         |
| type  | `CadBundleRuntime`                  | `../bundle/bundleSchema.js`                    | -                         |
| type  | `CheckpointTaskSessionInput`        | `../runtime/taskSession.js`                    | -                         |
| type  | `CheckpointTaskSessionOptions`      | `./contextProvider.js`                         | -                         |
| type  | `CheckpointTaskSessionResult`       | `./contextProvider.js`                         | -                         |
| type  | `ClearContextCachesResult`          | `./contextProvider.js`                         | -                         |
| type  | `CloseTaskSessionInput`             | `../runtime/taskSession.js`                    | -                         |
| type  | `CloseTaskSessionOptions`           | `./contextProvider.js`                         | -                         |
| type  | `CloseTaskSessionResult`            | `./contextProvider.js`                         | -                         |
| type  | `CognitionEdgeType`                 | `../cognition/graph.js`                        | -                         |
| type  | `CognitionGraph`                    | `../cognition/graph.js`                        | -                         |
| type  | `CognitionGraphEdge`                | `../cognition/graph.js`                        | -                         |
| type  | `CognitionGraphMetrics`             | `../cognition/graph.js`                        | -                         |
| type  | `CognitionGraphNode`                | `../cognition/graph.js`                        | -                         |
| type  | `CognitionNodeType`                 | `../cognition/graph.js`                        | -                         |
| type  | `ContextCacheStatusResult`          | `./contextProvider.js`                         | -                         |
| type  | `ContextDoctorCategory`             | `../context-engine/contextDoctor.js`           | -                         |
| type  | `ContextDoctorFinding`              | `../context-engine/contextDoctor.js`           | -                         |
| type  | `ContextDoctorReport`               | `../context-engine/contextDoctor.js`           | -                         |
| type  | `ContextDoctorSeverity`             | `../context-engine/contextDoctor.js`           | -                         |
| type  | `ContextIndexCacheStatus`           | `../runtime/contextIndexCache.js`              | -                         |
| type  | `ContextPackage`                    | `../context-engine/retrieval.js`               | -                         |
| type  | `ContextPackageDiagnostics`         | `../context-engine/retrieval.js`               | -                         |
| type  | `ContextPackageExclusion`           | `../context-engine/retrieval.js`               | -                         |
| type  | `ContextPackageExplanation`         | `../context-engine/retrieval.js`               | -                         |
| type  | `ContextPackageExplanationUnit`     | `../context-engine/retrieval.js`               | -                         |
| type  | `ContextPackageScoreContribution`   | `../context-engine/retrieval.js`               | -                         |
| type  | `ContextPackageUnit`                | `../context-engine/retrieval.js`               | -                         |
| type  | `ContextPortfolioDuplicateCluster`  | `../context-engine/contextValue.js`            | -                         |
| type  | `ContextPortfolioReport`            | `../context-engine/contextValue.js`            | -                         |
| type  | `ContextProviderOptions`            | `./contextProvider.js`                         | -                         |
| type  | `ContextSuggestion`                 | `../context-engine/contextSuggestionSchema.js` | -                         |
| type  | `ContextSuggestionBatch`            | `../context-engine/contextSuggestionSchema.js` | -                         |
| type  | `ContextSuggestionReason`           | `../context-engine/contextSuggestionSchema.js` | -                         |
| type  | `ContextSuggestionStatus`           | `../context-engine/contextSuggestionSchema.js` | -                         |
| type  | `ContextValueScoreReport`           | `../context-engine/contextValue.js`            | -                         |
| type  | `ContextValueUnitScore`             | `../context-engine/contextValue.js`            | -                         |
| type  | `EngineRunContextDoctorOptions`     | `../context-engine/contextDoctor.js`           | `RunContextDoctorOptions` |
| type  | `EngineRunGoalDoctorOptions`        | `../goal-tracker/goalDoctor.js`                | `RunGoalDoctorOptions`    |
| type  | `EvaluateRetrievalSuiteOptions`     | `../context-engine/evaluation.js`              | -                         |
| type  | `ExplainPackageOptions`             | `./contextProvider.js`                         | -                         |
| type  | `FeedbackAggregateMetrics`          | `../runtime/feedbackStore.js`                  | -                         |
| type  | `FeedbackStoreOptions`              | `../runtime/feedbackStore.js`                  | -                         |
| type  | `FitAcceptanceModelOptions`         | `../cognition/acceptanceModel.js`              | -                         |
| type  | `GetContextCacheStatusOptions`      | `./contextProvider.js`                         | -                         |
| type  | `GoalDoctorCategory`                | `../goal-tracker/goalDoctor.js`                | -                         |
| type  | `GoalDoctorFinding`                 | `../goal-tracker/goalDoctor.js`                | -                         |
| type  | `GoalDoctorGoalReport`              | `../goal-tracker/goalDoctor.js`                | -                         |
| type  | `GoalDoctorOverdueContext`          | `../goal-tracker/goalDoctor.js`                | -                         |
| type  | `GoalDoctorReport`                  | `../goal-tracker/goalDoctor.js`                | -                         |
| type  | `GoalDoctorSeverity`                | `../goal-tracker/goalDoctor.js`                | -                         |
| type  | `GraphNeighborsResult`              | `../cognition/graph.js`                        | -                         |
| type  | `HybridV2Settings`                  | `../context-engine/retrieval.js`               | -                         |
| type  | `LeaseRecord`                       | `../runtime/leases.js`                         | -                         |
| type  | `LeaseResourceType`                 | `../runtime/leases.js`                         | -                         |
| type  | `ListReviewDueOptions`              | `./contextProvider.js`                         | -                         |
| type  | `ListReviewDueResult`               | `./contextProvider.js`                         | -                         |
| type  | `MarkReviewedOptions`               | `./contextProvider.js`                         | -                         |
| type  | `MarkReviewedResult`                | `./contextProvider.js`                         | -                         |
| type  | `PlannerComponentInput`             | `../planning/htnPlanner.js`                    | -                         |
| type  | `PlannerGoalInput`                  | `../planning/htnPlanner.js`                    | -                         |
| type  | `PlannerGraphMetricsInput`          | `../planning/htnPlanner.js`                    | -                         |
| type  | `PlannerInvariantInput`             | `../planning/htnPlanner.js`                    | -                         |
| type  | `PlannerTaskFamily`                 | `../planning/htnPlanner.js`                    | -                         |
| type  | `PlanTaskInput`                     | `../planning/htnPlanner.js`                    | -                         |
| type  | `PluginRunOptions`                  | `./pluginRuntime.js`                           | -                         |
| type  | `PluginRuntimeOptions`              | `./pluginRuntime.js`                           | -                         |
| type  | `PortfolioReportOptions`            | `./contextProvider.js`                         | -                         |
| type  | `ProductivityEvent`                 | `../runtime/taskSession.js`                    | -                         |
| type  | `ProductivityStoreOptions`          | `../runtime/taskSession.js`                    | -                         |
| type  | `ProfileLocalRunOptions`            | `./contextProvider.js`                         | -                         |
| type  | `ProjectLayout`                     | `../runtime/projectLayout.js`                  | -                         |
| type  | `ProjectRootSource`                 | `../runtime/projectLayout.js`                  | -                         |
| type  | `ProtocolEventType`                 | `../runtime/taskSession.js`                    | -                         |
| type  | `RecordRetrievalFeedbackOptions`    | `./contextProvider.js`                         | -                         |
| type  | `RetrievalCorpusCacheStatus`        | `../runtime/contextCache.js`                   | -                         |
| type  | `RetrievalEvalCaseMetrics`          | `../context-engine/evaluation.js`              | -                         |
| type  | `RetrievalEvalCaseReport`           | `../context-engine/evaluation.js`              | -                         |
| type  | `RetrievalEvalGoal`                 | `../context-engine/evaluation.js`              | -                         |
| type  | `RetrievalEvalHardestCase`          | `../context-engine/evaluation.js`              | -                         |
| type  | `RetrievalEvalMethodReport`         | `../context-engine/evaluation.js`              | -                         |
| type  | `RetrievalEvalMode`                 | `../context-engine/evaluation.js`              | -                         |
| type  | `RetrievalEvalPackageRunMetadata`   | `../context-engine/evaluation.js`              | -                         |
| type  | `RetrievalEvalReport`               | `../context-engine/evaluation.js`              | -                         |
| type  | `RetrievalEvalTagMacro`             | `../context-engine/evaluation.js`              | -                         |
| type  | `RetrievalFeedbackEvent`            | `../runtime/feedbackStore.js`                  | -                         |
| type  | `RetrievalFeedbackInput`            | `../runtime/feedbackStore.js`                  | -                         |
| type  | `RetrievalProfile`                  | `../context-engine/retrievalProfileSchema.js`  | -                         |
| type  | `RetrievalProfileHybridV2`          | `../context-engine/retrievalProfileSchema.js`  | -                         |
| type  | `RetrievalProfilePackage`           | `../context-engine/retrievalProfileSchema.js`  | -                         |
| type  | `RetrievalProfilesDocument`         | `../context-engine/retrievalProfileSchema.js`  | -                         |
| type  | `RetrievalProfileSemsearch`         | `../context-engine/retrievalProfileSchema.js`  | -                         |
| type  | `RetrievalStrategy`                 | `../context-engine/retrieval.js`               | -                         |
| type  | `RetrievalTuneCandidateResult`      | `../context-engine/retrievalTuning.js`         | -                         |
| type  | `RetrievalTuneResult`               | `../context-engine/retrievalTuning.js`         | -                         |
| type  | `RetrievalWeights`                  | `../context-engine/retrieval.js`               | -                         |
| type  | `RunContextDoctorOptions`           | `./contextProvider.js`                         | -                         |
| type  | `RunGoalDoctorOptions`              | `./contextProvider.js`                         | -                         |
| type  | `ScoreAcceptanceFeatures`           | `../cognition/acceptanceModel.js`              | -                         |
| type  | `ScoreContextOptions`               | `./contextProvider.js`                         | -                         |
| type  | `ScoreContextResult`                | `./contextProvider.js`                         | -                         |
| type  | `SemsearchEmbeddingCacheStatus`     | `../runtime/contextCache.js`                   | -                         |
| type  | `StartTaskSessionInput`             | `../runtime/taskSession.js`                    | -                         |
| type  | `StartTaskSessionOptions`           | `./contextProvider.js`                         | -                         |
| type  | `StartTaskSessionResult`            | `./contextProvider.js`                         | -                         |
| type  | `SuggestContextOptions`             | `./contextProvider.js`                         | -                         |
| type  | `TaskPlan`                          | `../planning/htnPlanner.js`                    | -                         |
| type  | `TaskPlanStep`                      | `../planning/htnPlanner.js`                    | -                         |
| type  | `TaskPlanSummary`                   | `../planning/htnPlanner.js`                    | -                         |
| type  | `TaskSession`                       | `../runtime/taskSession.js`                    | -                         |
| type  | `TaskSessionCheckpoint`             | `../runtime/taskSession.js`                    | -                         |
| type  | `TaskSessionPlanSummary`            | `../runtime/taskSession.js`                    | -                         |
| type  | `TaskSessionProtocolEvent`          | `../runtime/taskSession.js`                    | -                         |
| type  | `TaskSessionStatus`                 | `../runtime/taskSession.js`                    | -                         |
| type  | `TaskSessionStoreOptions`           | `../runtime/taskSession.js`                    | -                         |
| type  | `TuneRetrievalProfileOptions`       | `../context-engine/retrievalTuning.js`         | -                         |
| type  | `WarmContextCachesOptions`          | `./contextProvider.js`                         | -                         |
| type  | `WarmContextCachesResult`           | `./contextProvider.js`                         | -                         |
| value | `acquireLease`                      | `../runtime/leases.js`                         | -                         |
| value | `AgentRunner`                       | `./agentRunner.js`                             | -                         |
| value | `AgentSessionSchema`                | `../telemetry/agentSession.js`                 | -                         |
| value | `AgentSessionSourceTypeSchema`      | `../telemetry/agentSession.js`                 | -                         |
| value | `AgentSessionStatusSchema`          | `../telemetry/agentSession.js`                 | -                         |
| value | `applyContextSuggestion`            | `../context-engine/contextSuggestion.js`       | -                         |
| value | `buildAgentRunTrace`                | `../agent/efficiency/index.js`                 | -                         |
| value | `buildAgentSessionFromLocalRun`     | `../telemetry/agentSession.js`                 | -                         |
| value | `buildBundleConflictEntry`          | `../bundle/bundleDiff.js`                      | -                         |
| value | `buildBundleConflictReport`         | `../bundle/bundleDiff.js`                      | -                         |
| value | `buildCognitionGraph`               | `../cognition/graph.js`                        | -                         |
| value | `buildContextPackage`               | `../context-engine/retrieval.js`               | -                         |
| value | `CadAgent`                          | `../agent/agentFacade.js`                      | -                         |
| value | `CadBundleRuntimeSchema`            | `../bundle/bundleSchema.js`                    | -                         |
| value | `CadBundleSchema`                   | `../bundle/bundleSchema.js`                    | -                         |
| value | `checkpointTaskSession`             | `../runtime/taskSession.js`                    | -                         |
| value | `clearContextCachesForKey`          | `../runtime/contextCache.js`                   | -                         |
| value | `closeTaskSession`                  | `../runtime/taskSession.js`                    | -                         |
| value | `ComponentStore`                    | `../component-registry/componentStore.js`      | -                         |
| value | `computeFeedbackAggregateMetrics`   | `../runtime/feedbackStore.js`                  | -                         |
| value | `computeGraphMetrics`               | `../cognition/graph.js`                        | -                         |
| value | `computeMetricsSummary`             | `../analytics/metrics.js`                      | -                         |
| value | `CONTEXT_INDEX_CACHE_VERSION`       | `../runtime/contextIndexCache.js`              | -                         |
| value | `ContextProvider`                   | `./contextProvider.js`                         | -                         |
| value | `ContextStore`                      | `../context-engine/contextStore.js`            | -                         |
| value | `createImportedAgentSession`        | `../telemetry/agentSession.js`                 | -                         |
| value | `DecisionHistoryStore`              | `../decision-recorder/decisionHistoryStore.js` | -                         |
| value | `DEFAULT_RETRIEVAL_WEIGHTS`         | `../context-engine/retrieval.js`               | -                         |
| value | `dismissContextSuggestion`          | `../context-engine/contextSuggestion.js`       | -                         |
| value | `evaluateRetrievalSuite`            | `../context-engine/evaluation.js`              | -                         |
| value | `fitAcceptanceModel`                | `../cognition/acceptanceModel.js`              | -                         |
| value | `formatContextUnitAsYaml`           | `../context-engine/serialize.js`               | -                         |
| value | `generateContextSuggestionBatch`    | `../context-engine/contextSuggestion.js`       | -                         |
| value | `getContextIndexCacheStatus`        | `../runtime/contextIndexCache.js`              | -                         |
| value | `getOrCreateRetrievalCorpusCache`   | `../runtime/contextCache.js`                   | -                         |
| value | `getRetrievalCorpusCacheStatus`     | `../runtime/contextCache.js`                   | -                         |
| value | `getSemsearchEmbeddingCacheStatus`  | `../runtime/contextCache.js`                   | -                         |
| value | `getTaskSession`                    | `../runtime/taskSession.js`                    | -                         |
| value | `GoalStore`                         | `../goal-tracker/goalStore.js`                 | -                         |
| value | `InvariantStore`                    | `../invariant-guardian/invariantStore.js`      | -                         |
| value | `IterationStore`                    | `../iteration-memory/iterationStore.js`        | -                         |
| value | `LeaseResourceTypeSchema`           | `../runtime/leases.js`                         | -                         |
| value | `LeaseSchema`                       | `../runtime/leases.js`                         | -                         |
| value | `listAgentSessions`                 | `../telemetry/agentSession.js`                 | -                         |
| value | `listContextSuggestions`            | `../context-engine/contextSuggestion.js`       | -                         |
| value | `listLeases`                        | `../runtime/leases.js`                         | -                         |
| value | `listTaskSessions`                  | `../runtime/taskSession.js`                    | -                         |
| value | `loadContextIndexCache`             | `../runtime/contextIndexCache.js`              | -                         |
| value | `loadRetrievalCorpusCache`          | `../runtime/contextCache.js`                   | -                         |
| value | `loadSemsearchEmbeddingCache`       | `../runtime/contextCache.js`                   | -                         |
| value | `normalizeBundleValue`              | `../bundle/bundleDiff.js`                      | -                         |
| value | `planTask`                          | `../planning/htnPlanner.js`                    | -                         |
| value | `PluginRuntime`                     | `./pluginRuntime.js`                           | -                         |
| value | `ProductivityEventSchema`           | `../runtime/taskSession.js`                    | -                         |
| value | `queryGraphNeighbors`               | `../cognition/graph.js`                        | -                         |
| value | `readAgentSession`                  | `../telemetry/agentSession.js`                 | -                         |
| value | `readProductivityEvents`            | `../runtime/taskSession.js`                    | -                         |
| value | `readRetrievalFeedbackEvents`       | `../runtime/feedbackStore.js`                  | -                         |
| value | `recordProductivityEvent`           | `../runtime/taskSession.js`                    | -                         |
| value | `recordRetrievalFeedback`           | `../runtime/feedbackStore.js`                  | -                         |
| value | `releaseLeaseById`                  | `../runtime/leases.js`                         | -                         |
| value | `releaseLeaseByResource`            | `../runtime/leases.js`                         | -                         |
| value | `renderTaskPlanMarkdown`            | `../planning/htnPlanner.js`                    | -                         |
| value | `resolveContextCacheKey`            | `../runtime/contextCache.js`                   | -                         |
| value | `resolvePathFromProjectRoot`        | `../runtime/projectLayout.js`                  | -                         |
| value | `resolveProjectLayout`              | `../runtime/projectLayout.js`                  | -                         |
| value | `resolveProjectRoot`                | `../runtime/projectLayout.js`                  | -                         |
| value | `RETRIEVAL_CORPUS_CACHE_VERSION`    | `../runtime/contextCache.js`                   | -                         |
| value | `runContextDoctor`                  | `../context-engine/contextDoctor.js`           | -                         |
| value | `runGoalDoctor`                     | `../goal-tracker/goalDoctor.js`                | -                         |
| value | `scoreAcceptancePrior`              | `../cognition/acceptanceModel.js`              | -                         |
| value | `semanticSearchContextUnits`        | `../context-engine/semanticSearch.js`          | -                         |
| value | `SEMSEARCH_EMBEDDING_CACHE_VERSION` | `../runtime/contextCache.js`                   | -                         |
| value | `sortBundleConflictEntries`         | `../bundle/bundleDiff.js`                      | -                         |
| value | `stableStringify`                   | `../bundle/bundleSchema.js`                    | -                         |
| value | `startTaskSession`                  | `../runtime/taskSession.js`                    | -                         |
| value | `syncAgentSessionFromLocalRun`      | `../telemetry/agentSession.js`                 | -                         |
| value | `TaskSessionSchema`                 | `../runtime/taskSession.js`                    | -                         |
| value | `TaskSessionStatusSchema`           | `../runtime/taskSession.js`                    | -                         |
| value | `toTaskSessionStrategy`             | `../runtime/taskSession.js`                    | -                         |
| value | `tuneRetrievalProfile`              | `../context-engine/retrievalTuning.js`         | -                         |
| value | `warmContextIndexCache`             | `../runtime/contextIndexCache.js`              | -                         |
| value | `warmRetrievalCorpusCache`          | `../runtime/contextCache.js`                   | -                         |
| value | `warmSemsearchEmbeddingCache`       | `../runtime/contextCache.js`                   | -                         |
| value | `writeAgentSession`                 | `../telemetry/agentSession.js`                 | -                         |

<!-- END GENERATED:sdk-export-table -->

---

## Learning Notes (Added)

### CLI vs SDK: when to use which

Use the **CLI** when you want:

- reproducible, auditable workflows in a terminal/CI,
- JSON output artifacts written to disk,
- store mutation with validation + index regeneration.

Use the **SDK** when you want:

- to embed ContextOS behavior inside another agent/runtime,
- programmatic access to package building, suggestion lifecycle, and feedback capture,
- in-process validation/search without shelling out.

### Minimal "ContextProvider" usage pattern (practical)

```ts
import { ContextProvider } from 'context-aware-development';

const provider = new ContextProvider({ projectRoot: process.cwd() });
const pkg = await provider.buildPackageText({
  task: 'Fix invariant drift bug',
  format: 'summary'
});
console.log(pkg);
```

### Edge cases to keep in mind

- **Project root resolution matters**: when embedding in tools that run from subdirectories, pass `projectRoot`.
- **Caches are local-state**: caches under `.cad/` are optimizations; correctness should not depend on them.
- **Determinism is a contract**: avoid injecting "current time" or random values into ranking/selection without a clear opt-in.
