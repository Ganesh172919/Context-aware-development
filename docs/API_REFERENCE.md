# API Reference (cad-sdk)

The repository includes a minimal SDK under `src/cad-sdk/` intended for programmatic integration of ContextOS workflows.

Build output:

- `dist/cad-sdk/index.js`

Source:

- `src/cad-sdk/index.ts`

Published entrypoint:

- `import { … } from 'context-aware-development'`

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

### `buildPackage(options?)`

```ts
const pkg = await provider.buildPackage({
  task: 'goal alignment',
  goalIds: ['GOAL-001'],
  components: ['COMP-003'],
  layer: 3,
  budgetChars: 4000,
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
- `retrievalWeights` is additive and optional; omitted weights keep defaults.
- `strategy` defaults to `legacy`; `hybrid-v2` is opt-in.
- diagnostics are opt-in; when enabled, package units include score breakdown and exclusions.

### `buildPackageText(options?)`

```ts
const text = await provider.buildPackageText({ task: 'Add invariant check', format: 'summary' });
```

`format`:

- `summary` (default): prints task/goals/components/budget and a bullet list of selected units
- `ids`: newline-separated CTX IDs
- `yaml`: concatenated YAML docs, each preceded by `---`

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
  - `ContextPackageUnit`
  - `ContextPackageDiagnostics`
  - `ContextPackageExclusion`
  - `ContextPackageScoreContribution`
  - `RetrievalStrategy`
  - `HybridV2Settings`
  - `RetrievalWeights`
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
      budget_chars: 4000
      max_units: 20
      strategy: legacy
      hybrid_v2:
        lexical_rarity_boost: 1.8
        related_proximity_boost: 1.3
      weights:
        task_token: 10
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
- optional feedback alignment metrics when `feedbackEvents` are provided,
- a machine-readable `recommended_profile` object,
- `recommended_profile_yaml` for direct profile file updates.

## Non-breaking policy for retrieval additions

Retrieval tuning and diagnostics were added as opt-in fields/flags:

- existing defaults remain unchanged when new options are omitted,
- existing output format remains unchanged unless diagnostics is explicitly enabled.

## API stability policy (current reality)

The SDK is early-stage (pre-`1.0.0`). SemVer is used, but breaking changes may still occur before `1.0.0`.

Guidance:

- Pin exact versions in production consumers.
- Track changes in `CHANGELOG.md`.
