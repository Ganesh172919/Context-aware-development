/**
 * Retrieval evaluation harness.
 *
 * Evaluates deterministic retrieval quality for:
 * - `buildContextPackage()`
 * - `semanticSearchContextUnits()`
 */
import {
  buildContextPackage,
  precomputeRetrievalCorpusCaches,
  precomputeRetrievalHaystacks,
  type HybridV2Settings,
  type ContextPackageGoal,
  type RetrievalCorpusCaches,
  type RetrievalHaystackCache,
  type RetrievalStrategy,
  type RetrievalWeights
} from './retrieval.js';
import type { AcceptanceModel } from '../cognition/acceptanceModel.js';
import {
  precomputeSemanticEmbeddings,
  semanticSearchContextUnits,
  type SemanticEmbeddingCache
} from './semanticSearch.js';
import type { ParsedContextUnit } from './io.js';
import type { RetrievalEvalCase, RetrievalEvalSuite } from './evalSchema.js';

export type RetrievalEvalMode = 'package' | 'semsearch' | 'both';

export type RetrievalEvalGoal = ContextPackageGoal & {
  status: string;
};

export type RetrievalEvalCaseMetrics = {
  precision_at_k: number;
  recall_at_k: number;
  mrr_at_k: number;
};

export type RetrievalEvalCaseMetadata = {
  tags?: string[];
  family?: string;
  difficulty?: 'easy' | 'medium' | 'hard';
};

export type RetrievalEvalCaseReport = RetrievalEvalCaseMetrics & {
  case_id: string;
  query: string;
  expected_ids: string[];
  retrieved_ids: string[];
  hits: string[];
  misses: string[];
  metadata?: RetrievalEvalCaseMetadata;
};

export type RetrievalEvalTagMacro = RetrievalEvalCaseMetrics & {
  case_count: number;
};

export type RetrievalEvalHardestCase = {
  case_id: string;
  query: string;
  precision_at_k: number;
  recall_at_k: number;
  mrr_at_k: number;
  hit_count: number;
  miss_count: number;
  expected_count: number;
  metadata?: RetrievalEvalCaseMetadata;
};

export type RetrievalEvalMethodReport = {
  top_k: number;
  macro: RetrievalEvalCaseMetrics;
  cases: RetrievalEvalCaseReport[];
  per_tag_macro?: Record<string, RetrievalEvalTagMacro>;
  zero_hit_case_ids?: string[];
  hardest_cases?: RetrievalEvalHardestCase[];
};

export type RetrievalEvalPackageRunMetadata = {
  requested_strategy: RetrievalStrategy;
  effective_strategy: RetrievalStrategy;
  feedback_file?: string;
  feedback_events: number;
  feedback_model_applied: boolean;
  acceptance_weight: number;
  fallback_reason?: string;
};

export type RetrievalEvalReport = {
  generated_at: string;
  mode: RetrievalEvalMode;
  top_k: number;
  suite: {
    version: number;
    case_count: number;
    metadata?: RetrievalEvalSuite['metadata'];
  };
  package_run?: RetrievalEvalPackageRunMetadata;
  package?: RetrievalEvalMethodReport;
  semsearch?: RetrievalEvalMethodReport;
};

export type EvaluateRetrievalSuiteOptions = {
  suite: RetrievalEvalSuite;
  units: ParsedContextUnit[];
  goals: RetrievalEvalGoal[];
  mode?: RetrievalEvalMode;
  topK?: number;
  packageOptions?: {
    layer?: number;
    budgetChars?: number;
    maxUnits?: number;
    includeDeprecated?: boolean;
    weights?: Partial<RetrievalWeights>;
    strategy?: RetrievalStrategy;
    hybridV2?: Partial<HybridV2Settings>;
    acceptanceModel?: AcceptanceModel;
    acceptanceWeight?: number;
    haystackCache?: RetrievalHaystackCache;
    tokenDocumentFrequency?: Map<string, number>;
    relatedGraph?: Map<string, string[]>;
    costCharsById?: Map<string, number>;
    corpusIndex?: RetrievalCorpusCaches['index'];
  };
  packageRunMetadata?: RetrievalEvalPackageRunMetadata;
  semsearchOptions?: {
    dims?: number;
    limit?: number;
    includeDeprecated?: boolean;
    embeddingCache?: SemanticEmbeddingCache;
  };
};

function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function computeCaseMetrics(
  expectedIds: string[],
  retrievedIds: string[],
  topK: number
): RetrievalEvalCaseMetrics {
  const expectedSet = new Set(expectedIds);
  const top = retrievedIds.slice(0, topK);
  const hitCount = top.filter((id) => expectedSet.has(id)).length;

  const precisionDenominator = Math.max(1, Math.min(topK, top.length));
  const precision = hitCount / precisionDenominator;
  const recall = expectedSet.size === 0 ? 0 : hitCount / expectedSet.size;

  let reciprocalRank = 0;
  for (let i = 0; i < top.length; i++) {
    const id = top[i];
    if (id && expectedSet.has(id)) {
      reciprocalRank = 1 / (i + 1);
      break;
    }
  }

  return {
    precision_at_k: precision,
    recall_at_k: recall,
    mrr_at_k: reciprocalRank
  };
}

function computeMethodMacro(cases: RetrievalEvalCaseReport[]): RetrievalEvalCaseMetrics {
  return {
    precision_at_k: mean(cases.map((item) => item.precision_at_k)),
    recall_at_k: mean(cases.map((item) => item.recall_at_k)),
    mrr_at_k: mean(cases.map((item) => item.mrr_at_k))
  };
}

function resolveGoalsForCase(
  entry: RetrievalEvalCase,
  goals: RetrievalEvalGoal[]
): ContextPackageGoal[] {
  if (entry.goal_ids === undefined) {
    return goals
      .filter((goal) => goal.status === 'active')
      .map((goal) => ({
        id: goal.id,
        statement: goal.statement,
        related_context: goal.related_context
      }));
  }
  if (entry.goal_ids.length === 0) return [];

  const byId = new Map(goals.map((goal) => [goal.id, goal]));
  const selected: ContextPackageGoal[] = [];
  for (const goalId of entry.goal_ids) {
    const goal = byId.get(goalId);
    if (!goal) throw new Error(`Eval case ${entry.id}: goal not found: ${goalId}`);
    selected.push({
      id: goal.id,
      statement: goal.statement,
      related_context: goal.related_context
    });
  }
  return selected;
}

function caseMetadata(entry: RetrievalEvalCase): RetrievalEvalCaseMetadata | undefined {
  const tags = entry.tags?.map((tag) => tag.trim()).filter(Boolean);
  if (!tags?.length && !entry.family && !entry.difficulty) return undefined;
  return {
    ...(tags && tags.length > 0 ? { tags } : {}),
    ...(entry.family ? { family: entry.family } : {}),
    ...(entry.difficulty ? { difficulty: entry.difficulty } : {})
  };
}

function buildPackageCaseReport(
  entry: RetrievalEvalCase,
  options: EvaluateRetrievalSuiteOptions,
  topK: number,
  caches: {
    haystackCache: RetrievalHaystackCache;
    tokenDocumentFrequency: Map<string, number>;
    relatedGraph: Map<string, string[]>;
    costCharsById: Map<string, number>;
    corpusIndex: RetrievalCorpusCaches['index'];
  }
): RetrievalEvalCaseReport {
  const task = entry.task?.trim();
  const pkg = buildContextPackage({
    units: options.units,
    goals: resolveGoalsForCase(entry, options.goals),
    components: entry.components ?? [],
    ...(task ? { task } : {}),
    ...(options.packageOptions?.layer !== undefined ? { layer: options.packageOptions.layer } : {}),
    ...(options.packageOptions?.budgetChars !== undefined
      ? { budgetChars: options.packageOptions.budgetChars }
      : {}),
    ...(options.packageOptions?.maxUnits !== undefined
      ? { maxUnits: options.packageOptions.maxUnits }
      : {}),
    ...(options.packageOptions?.includeDeprecated !== undefined
      ? { includeDeprecated: options.packageOptions.includeDeprecated }
      : {}),
    ...(options.packageOptions?.strategy !== undefined
      ? { strategy: options.packageOptions.strategy }
      : {}),
    ...(options.packageOptions?.hybridV2 !== undefined
      ? { hybridV2: options.packageOptions.hybridV2 }
      : {}),
    ...(options.packageOptions?.weights !== undefined
      ? { weights: options.packageOptions.weights }
      : {}),
    ...(options.packageOptions?.acceptanceModel !== undefined
      ? { acceptanceModel: options.packageOptions.acceptanceModel }
      : {}),
    ...(options.packageOptions?.acceptanceWeight !== undefined
      ? { acceptanceWeight: options.packageOptions.acceptanceWeight }
      : {}),
    haystackCache: caches.haystackCache,
    tokenDocumentFrequency: caches.tokenDocumentFrequency,
    relatedGraph: caches.relatedGraph,
    costCharsById: caches.costCharsById,
    corpusIndex: caches.corpusIndex
  });

  const retrievedIds = pkg.units.map((unit) => unit.unit.id);
  const metrics = computeCaseMetrics(entry.expected_ids, retrievedIds, topK);
  const expectedSet = new Set(entry.expected_ids);
  const hits = retrievedIds.slice(0, topK).filter((id) => expectedSet.has(id));
  const misses = entry.expected_ids.filter((id) => !retrievedIds.slice(0, topK).includes(id));
  const metadata = caseMetadata(entry);

  return {
    case_id: entry.id,
    query: task ?? '',
    expected_ids: [...entry.expected_ids],
    retrieved_ids: retrievedIds.slice(0, topK),
    hits,
    misses,
    ...metrics,
    ...(metadata ? { metadata } : {})
  };
}

function buildSemanticCaseReport(
  entry: RetrievalEvalCase,
  options: EvaluateRetrievalSuiteOptions,
  topK: number,
  embeddingCache?: SemanticEmbeddingCache
): RetrievalEvalCaseReport {
  const query = entry.semsearch_query?.trim() || entry.task?.trim() || '';
  if (!query) throw new Error(`Eval case ${entry.id}: semsearch requires task or semsearch_query`);

  const limit = options.semsearchOptions?.limit ?? topK;
  const results = semanticSearchContextUnits(options.units, query, {
    limit,
    ...(options.semsearchOptions?.dims !== undefined
      ? { dims: options.semsearchOptions.dims }
      : {}),
    ...(options.semsearchOptions?.includeDeprecated !== undefined
      ? { includeDeprecated: options.semsearchOptions.includeDeprecated }
      : {}),
    ...(embeddingCache ? { embeddingCache } : {})
  });

  const retrievedIds = results.map((result) => result.unit.id);
  const metrics = computeCaseMetrics(entry.expected_ids, retrievedIds, topK);
  const expectedSet = new Set(entry.expected_ids);
  const hits = retrievedIds.slice(0, topK).filter((id) => expectedSet.has(id));
  const misses = entry.expected_ids.filter((id) => !retrievedIds.slice(0, topK).includes(id));
  const metadata = caseMetadata(entry);

  return {
    case_id: entry.id,
    query,
    expected_ids: [...entry.expected_ids],
    retrieved_ids: retrievedIds.slice(0, topK),
    hits,
    misses,
    ...metrics,
    ...(metadata ? { metadata } : {})
  };
}

function computePerTagMacro(
  cases: RetrievalEvalCaseReport[]
): Record<string, RetrievalEvalTagMacro> | undefined {
  const byTag = new Map<string, RetrievalEvalCaseReport[]>();
  for (const item of cases) {
    for (const tag of item.metadata?.tags ?? []) {
      const normalized = tag.trim().toLowerCase();
      if (!normalized) continue;
      const list = byTag.get(normalized) ?? [];
      list.push(item);
      byTag.set(normalized, list);
    }
  }
  if (byTag.size === 0) return undefined;

  const out: Record<string, RetrievalEvalTagMacro> = {};
  for (const [tag, taggedCases] of [...byTag.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const macro = computeMethodMacro(taggedCases);
    out[tag] = { ...macro, case_count: taggedCases.length };
  }
  return out;
}

function computeZeroHitCaseIds(cases: RetrievalEvalCaseReport[]): string[] | undefined {
  const ids = cases.filter((entry) => entry.hits.length === 0).map((entry) => entry.case_id);
  if (ids.length === 0) return undefined;
  return ids.sort((a, b) => a.localeCompare(b));
}

function computeHardestCases(
  cases: RetrievalEvalCaseReport[]
): RetrievalEvalHardestCase[] | undefined {
  if (cases.length === 0) return undefined;
  const ranked = cases
    .slice()
    .sort((a, b) => {
      if (a.recall_at_k !== b.recall_at_k) return a.recall_at_k - b.recall_at_k;
      if (a.mrr_at_k !== b.mrr_at_k) return a.mrr_at_k - b.mrr_at_k;
      if (a.precision_at_k !== b.precision_at_k) return a.precision_at_k - b.precision_at_k;
      if (a.misses.length !== b.misses.length) return b.misses.length - a.misses.length;
      return a.case_id.localeCompare(b.case_id);
    })
    .slice(0, 10)
    .map((entry) => ({
      case_id: entry.case_id,
      query: entry.query,
      precision_at_k: entry.precision_at_k,
      recall_at_k: entry.recall_at_k,
      mrr_at_k: entry.mrr_at_k,
      hit_count: entry.hits.length,
      miss_count: entry.misses.length,
      expected_count: entry.expected_ids.length,
      ...(entry.metadata ? { metadata: entry.metadata } : {})
    }));
  return ranked;
}

function buildMethodReport(
  topK: number,
  cases: RetrievalEvalCaseReport[]
): RetrievalEvalMethodReport {
  const perTag = computePerTagMacro(cases);
  const zeroHit = computeZeroHitCaseIds(cases);
  const hardest = computeHardestCases(cases);
  return {
    top_k: topK,
    macro: computeMethodMacro(cases),
    cases,
    ...(perTag ? { per_tag_macro: perTag } : {}),
    ...(zeroHit ? { zero_hit_case_ids: zeroHit } : {}),
    ...(hardest ? { hardest_cases: hardest } : {})
  };
}

export function evaluateRetrievalSuite(
  options: EvaluateRetrievalSuiteOptions
): RetrievalEvalReport {
  const topK = options.topK ?? 10;
  if (!Number.isFinite(topK) || topK <= 0) {
    throw new Error(`Invalid topK ${String(topK)}; expected a positive integer`);
  }

  const mode = options.mode ?? 'both';
  const report: RetrievalEvalReport = {
    generated_at: new Date().toISOString(),
    mode,
    top_k: topK,
    suite: {
      version: options.suite.version,
      case_count: options.suite.cases.length,
      ...(options.suite.metadata ? { metadata: options.suite.metadata } : {})
    }
  };

  if (mode === 'package' || mode === 'both') {
    let corpusCaches: RetrievalCorpusCaches | undefined;
    const hasAllProvidedCaches =
      options.packageOptions?.haystackCache !== undefined &&
      options.packageOptions.tokenDocumentFrequency !== undefined &&
      options.packageOptions.relatedGraph !== undefined &&
      options.packageOptions.costCharsById !== undefined &&
      options.packageOptions.corpusIndex !== undefined;
    if (!hasAllProvidedCaches) {
      corpusCaches = precomputeRetrievalCorpusCaches(options.units, {
        includeDeprecated: options.packageOptions?.includeDeprecated ?? false
      });
    }
    const retrievalCaches = {
      haystackCache:
        options.packageOptions?.haystackCache ??
        corpusCaches?.haystackCache ??
        precomputeRetrievalHaystacks(options.units),
      tokenDocumentFrequency:
        options.packageOptions?.tokenDocumentFrequency ??
        corpusCaches?.token_df ??
        new Map<string, number>(),
      relatedGraph:
        options.packageOptions?.relatedGraph ??
        corpusCaches?.related_graph ??
        new Map<string, string[]>(),
      costCharsById:
        options.packageOptions?.costCharsById ??
        corpusCaches?.cost_chars_by_id ??
        new Map<string, number>(),
      corpusIndex:
        options.packageOptions?.corpusIndex ??
        corpusCaches?.index ??
        precomputeRetrievalCorpusCaches(options.units, {
          includeDeprecated: options.packageOptions?.includeDeprecated ?? false
        }).index
    };
    const pkgCases = options.suite.cases.map((entry) =>
      buildPackageCaseReport(entry, options, topK, retrievalCaches)
    );
    report.package = buildMethodReport(topK, pkgCases);
    if (options.packageRunMetadata) {
      report.package_run = options.packageRunMetadata;
    }
  }

  if (mode === 'semsearch' || mode === 'both') {
    const dims = options.semsearchOptions?.dims ?? 512;
    const embeddingCache =
      options.semsearchOptions?.embeddingCache ?? precomputeSemanticEmbeddings(options.units, dims);
    const searchCases = options.suite.cases.map((entry) =>
      buildSemanticCaseReport(entry, options, topK, embeddingCache)
    );
    report.semsearch = buildMethodReport(topK, searchCases);
  }

  return report;
}
