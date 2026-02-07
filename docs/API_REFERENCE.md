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
  includeDeprecated: false
});
```

Returns a `ContextPackage` (same structure as `cad ctx package --json` output).

Behavior:

- if `goalIds` is omitted or empty, it uses all active goals from the goals registry.

### `buildPackageText(options?)`

```ts
const text = await provider.buildPackageText({ task: 'Add invariant check', format: 'summary' });
```

`format`:

- `summary` (default): prints task/goals/components/budget and a bullet list of selected units
- `ids`: newline-separated CTX IDs
- `yaml`: concatenated YAML docs, each preceded by `---`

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
  - `semanticSearchContextUnits`
  - `formatContextUnitAsYaml`
- Analytics:
  - `computeMetricsSummary`
- Bundles:
  - `CadBundleSchema`
  - `stableStringify`

## API stability policy (current reality)

The SDK is early-stage (pre-`1.0.0`). SemVer is used, but breaking changes may still occur before `1.0.0`.

Guidance:

- Pin exact versions in production consumers.
- Track changes in `CHANGELOG.md`.
