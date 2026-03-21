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
  ApplySuggestionOptions,
  BuildPackageOptions,
  BuildPackageTextOptions,
  CheckpointTaskSessionOptions,
  CheckpointTaskSessionResult,
  CloseTaskSessionOptions,
  CloseTaskSessionResult,
  ClearContextCachesResult,
  ContextProviderOptions,
  ContextCacheStatusResult,
  ExplainPackageOptions,
  GetContextCacheStatusOptions,
  ListReviewDueOptions,
  ListReviewDueResult,
  MarkReviewedOptions,
  MarkReviewedResult,
  PortfolioReportOptions,
  ProfileLocalRunOptions,
  RecordRetrievalFeedbackOptions,
  RunContextDoctorOptions,
  RunGoalDoctorOptions,
  ScoreContextOptions,
  ScoreContextResult,
  StartTaskSessionOptions,
  StartTaskSessionResult,
  SuggestContextOptions,
  WarmContextCachesOptions,
  WarmContextCachesResult
} from './contextProvider.js';

export { AgentRunner } from './agentRunner.js';
export type { AgentRunResult, AgentRunnerOptions } from './agentRunner.js';

// Experimental agent orchestration exports. These remain active but may evolve
// faster than the stable retrieval, bundle, task-session, and runtime APIs.
export { CadAgent } from '../agent/agentFacade.js';
export type { CadAgentRunOptions } from '../agent/agentFacade.js';

export { PluginRuntime } from './pluginRuntime.js';
export type { PluginRunOptions, PluginRuntimeOptions } from './pluginRuntime.js';

export { ContextStore } from '../context-engine/contextStore.js';
export { buildContextPackage, DEFAULT_RETRIEVAL_WEIGHTS } from '../context-engine/retrieval.js';
export type {
  BuildContextPackageOptions,
  HybridV2Settings,
  ContextPackage,
  ContextPackageDiagnostics,
  ContextPackageExplanation,
  ContextPackageExplanationUnit,
  ContextPackageExclusion,
  ContextPackageScoreContribution,
  ContextPackageUnit,
  AdaptiveTaskFamily,
  AdaptiveV1Diagnostics,
  AdaptiveV2Diagnostics,
  RetrievalStrategy,
  RetrievalWeights
} from '../context-engine/retrieval.js';
export { buildAgentRunTrace } from '../agent/efficiency/index.js';
export type {
  AgentBudgetSummary,
  AgentCacheEffectiveness,
  AgentCostBreakdown,
  AgentOptimizationRecommendation,
  AgentOptimizationReport,
  AgentProviderCacheHint,
  AgentRunTrace,
  AgentTokenUsageSummary,
  AgentWasteDriver
} from '../agent/efficiency/index.js';
export {
  AgentSessionSchema,
  AgentSessionSourceTypeSchema,
  AgentSessionStatusSchema,
  buildAgentSessionFromLocalRun,
  createImportedAgentSession,
  listAgentSessions,
  readAgentSession,
  syncAgentSessionFromLocalRun,
  writeAgentSession
} from '../telemetry/agentSession.js';
export type {
  AgentSession,
  AgentSessionArtifact,
  AgentSessionSourceType,
  AgentSessionStatus,
  AgentSessionTokenUsage
} from '../telemetry/agentSession.js';
export { semanticSearchContextUnits } from '../context-engine/semanticSearch.js';
export {
  applyContextSuggestion,
  dismissContextSuggestion,
  generateContextSuggestionBatch,
  listContextSuggestions
} from '../context-engine/contextSuggestion.js';
export type {
  ContextSuggestion,
  ContextSuggestionBatch,
  ContextSuggestionReason,
  ContextSuggestionStatus
} from '../context-engine/contextSuggestionSchema.js';
export { evaluateRetrievalSuite } from '../context-engine/evaluation.js';
export type {
  EvaluateRetrievalSuiteOptions,
  RetrievalEvalCaseMetrics,
  RetrievalEvalCaseReport,
  RetrievalEvalGoal,
  RetrievalEvalHardestCase,
  RetrievalEvalMethodReport,
  RetrievalEvalMode,
  RetrievalEvalPackageRunMetadata,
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
  RetrievalProfileHybridV2,
  RetrievalProfilePackage,
  RetrievalProfileSemsearch,
  RetrievalProfilesDocument
} from '../context-engine/retrievalProfileSchema.js';
export { formatContextUnitAsYaml } from '../context-engine/serialize.js';
export { runContextDoctor } from '../context-engine/contextDoctor.js';
export type {
  ContextDoctorCategory,
  ContextDoctorFinding,
  ContextDoctorReport,
  ContextDoctorSeverity,
  RunContextDoctorOptions as EngineRunContextDoctorOptions
} from '../context-engine/contextDoctor.js';
export type {
  ContextPortfolioDuplicateCluster,
  ContextPortfolioReport,
  ContextValueScoreReport,
  ContextValueUnitScore
} from '../context-engine/contextValue.js';

// Experimental cognition/planning exports.
export {
  buildCognitionGraph,
  computeGraphMetrics,
  queryGraphNeighbors
} from '../cognition/graph.js';
export { fitAcceptanceModel, scoreAcceptancePrior } from '../cognition/acceptanceModel.js';
export type {
  BuildCognitionGraphInput,
  CognitionEdgeType,
  CognitionGraph,
  CognitionGraphEdge,
  CognitionGraphMetrics,
  CognitionGraphNode,
  CognitionNodeType,
  GraphNeighborsResult
} from '../cognition/graph.js';
export type {
  AcceptanceFeedbackEvent,
  AcceptanceModel,
  AcceptanceModelPosterior,
  AcceptanceModelUnit,
  AcceptanceScore,
  FitAcceptanceModelOptions,
  ScoreAcceptanceFeatures
} from '../cognition/acceptanceModel.js';
export { planTask, renderTaskPlanMarkdown } from '../planning/htnPlanner.js';
export type {
  PlannerComponentInput,
  PlannerGoalInput,
  PlannerGraphMetricsInput,
  PlannerInvariantInput,
  PlannerTaskFamily,
  PlanTaskInput,
  TaskPlan,
  TaskPlanStep,
  TaskPlanSummary
} from '../planning/htnPlanner.js';

export { GoalStore } from '../goal-tracker/goalStore.js';
export { DecisionHistoryStore } from '../decision-recorder/decisionHistoryStore.js';
export { InvariantStore } from '../invariant-guardian/invariantStore.js';
export { ComponentStore } from '../component-registry/componentStore.js';
export { IterationStore } from '../iteration-memory/iterationStore.js';

export { computeMetricsSummary } from '../analytics/metrics.js';
export {
  computeFeedbackAggregateMetrics,
  readRetrievalFeedbackEvents,
  recordRetrievalFeedback
} from '../runtime/feedbackStore.js';
export type {
  FeedbackAggregateMetrics,
  FeedbackStoreOptions,
  RetrievalFeedbackEvent,
  RetrievalFeedbackInput
} from '../runtime/feedbackStore.js';
export {
  TaskSessionSchema,
  TaskSessionStatusSchema,
  ProductivityEventSchema,
  checkpointTaskSession,
  closeTaskSession,
  getTaskSession,
  listTaskSessions,
  readProductivityEvents,
  recordProductivityEvent,
  startTaskSession,
  toTaskSessionStrategy
} from '../runtime/taskSession.js';
export type {
  CloseTaskSessionInput,
  CheckpointTaskSessionInput,
  ProtocolEventType,
  ProductivityEvent,
  ProductivityStoreOptions,
  StartTaskSessionInput,
  TaskSessionPlanSummary,
  TaskSessionProtocolEvent,
  TaskSession,
  TaskSessionCheckpoint,
  TaskSessionStatus,
  TaskSessionStoreOptions
} from '../runtime/taskSession.js';
export {
  LeaseSchema,
  LeaseResourceTypeSchema,
  acquireLease,
  listLeases,
  releaseLeaseById,
  releaseLeaseByResource
} from '../runtime/leases.js';
export type { LeaseRecord, LeaseResourceType } from '../runtime/leases.js';
export {
  CadBundleSchema,
  CadBundleRuntimeSchema,
  stableStringify
} from '../bundle/bundleSchema.js';
export {
  buildBundleConflictEntry,
  buildBundleConflictReport,
  normalizeBundleValue,
  sortBundleConflictEntries
} from '../bundle/bundleDiff.js';
export type { CadBundle, CadBundleRuntime } from '../bundle/bundleSchema.js';
export type {
  BundleConflictEntry,
  BundleConflictReport,
  BundleConflictStrategy,
  BundleFieldDiff,
  BundleStoreName
} from '../bundle/bundleDiff.js';

export {
  resolveProjectLayout,
  resolveProjectRoot,
  resolvePathFromProjectRoot
} from '../runtime/projectLayout.js';
export type { ProjectLayout, ProjectRootSource } from '../runtime/projectLayout.js';

export {
  CONTEXT_INDEX_CACHE_VERSION,
  getContextIndexCacheStatus,
  loadContextIndexCache,
  warmContextIndexCache
} from '../runtime/contextIndexCache.js';
export type { ContextIndexCacheStatus } from '../runtime/contextIndexCache.js';

export {
  RETRIEVAL_CORPUS_CACHE_VERSION,
  SEMSEARCH_EMBEDDING_CACHE_VERSION,
  clearContextCachesForKey,
  getOrCreateRetrievalCorpusCache,
  getRetrievalCorpusCacheStatus,
  getSemsearchEmbeddingCacheStatus,
  loadRetrievalCorpusCache,
  loadSemsearchEmbeddingCache,
  resolveContextCacheKey,
  warmRetrievalCorpusCache,
  warmSemsearchEmbeddingCache
} from '../runtime/contextCache.js';
export type {
  RetrievalCorpusCacheStatus,
  SemsearchEmbeddingCacheStatus
} from '../runtime/contextCache.js';

export { runGoalDoctor } from '../goal-tracker/goalDoctor.js';
export type {
  GoalDoctorCategory,
  GoalDoctorFinding,
  GoalDoctorGoalReport,
  GoalDoctorOverdueContext,
  GoalDoctorReport,
  GoalDoctorSeverity,
  RunGoalDoctorOptions as EngineRunGoalDoctorOptions
} from '../goal-tracker/goalDoctor.js';
