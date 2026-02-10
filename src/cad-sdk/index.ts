/**
 * `cad-sdk` public export surface.
 *
 * This module re-exports the minimal SDK API intended for:
 * - agent runtimes that want to integrate ContextOS programmatically, and
 * - tooling that wants to reuse store parsing/validation without invoking the CLI.
 *
 * Stability note:
 * - Treat changes here as “public API changes” if you publish the SDK.
 * - Prefer additive exports to avoid breaking downstream integrations.
 *
 * References:
 * - API reference: `docs/API_REFERENCE.md`
 */
export { ContextProvider } from './contextProvider.js';
export type {
  BuildPackageOptions,
  BuildPackageTextOptions,
  ContextProviderOptions
} from './contextProvider.js';

export { ContextStore } from '../context-engine/contextStore.js';
export { buildContextPackage, DEFAULT_RETRIEVAL_WEIGHTS } from '../context-engine/retrieval.js';
export type {
  BuildContextPackageOptions,
  ContextPackage,
  ContextPackageDiagnostics,
  ContextPackageExclusion,
  ContextPackageScoreContribution,
  ContextPackageUnit,
  RetrievalWeights
} from '../context-engine/retrieval.js';
export { semanticSearchContextUnits } from '../context-engine/semanticSearch.js';
export { evaluateRetrievalSuite } from '../context-engine/evaluation.js';
export type {
  EvaluateRetrievalSuiteOptions,
  RetrievalEvalCaseMetrics,
  RetrievalEvalCaseReport,
  RetrievalEvalGoal,
  RetrievalEvalHardestCase,
  RetrievalEvalMethodReport,
  RetrievalEvalMode,
  RetrievalEvalReport,
  RetrievalEvalTagMacro
} from '../context-engine/evaluation.js';
export { tuneRetrievalProfile } from '../context-engine/retrievalTuning.js';
export type {
  RetrievalTuneCandidateResult,
  RetrievalTuneResult,
  TuneRetrievalProfileOptions
} from '../context-engine/retrievalTuning.js';
export type {
  RetrievalProfile,
  RetrievalProfilePackage,
  RetrievalProfileSemsearch,
  RetrievalProfilesDocument
} from '../context-engine/retrievalProfileSchema.js';
export { formatContextUnitAsYaml } from '../context-engine/serialize.js';

export { GoalStore } from '../goal-tracker/goalStore.js';
export { DecisionHistoryStore } from '../decision-recorder/decisionHistoryStore.js';
export { InvariantStore } from '../invariant-guardian/invariantStore.js';
export { ComponentStore } from '../component-registry/componentStore.js';
export { IterationStore } from '../iteration-memory/iterationStore.js';

export { computeMetricsSummary } from '../analytics/metrics.js';
export { CadBundleSchema, stableStringify } from '../bundle/bundleSchema.js';
