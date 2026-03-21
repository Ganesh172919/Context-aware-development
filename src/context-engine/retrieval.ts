/**
 * Context package retrieval (budgeted selection).
 *
 * `buildContextPackage()` is the core retrieval primitive. It selects relevant
 * context units for a task while enforcing a character budget and max unit cap.
 *
 * Strategies:
 * - `legacy`: compatibility behavior equivalent to pre-0.4 defaults
 * - `hybrid-v2`: legacy plus lexical-rarity and related-proximity boosts
 * - `adaptive-v1`: deterministic task-family adaptation of layer, component anchors, and weights
 * - `adaptive-v2`: adaptive-v1 plus Bayesian acceptance priors from feedback
 */
import { formatContextUnitAsYaml } from './serialize.js';
import type { ParsedContextUnit } from './io.js';
import { tokenizeOrdered, tokenizeUnique } from '../shared/tokenization.js';
import { scoreAcceptancePrior, type AcceptanceModel } from '../cognition/acceptanceModel.js';
import {
  DEFAULT_CHARS_PER_TOKEN,
  estimateCharsForTokens,
  estimateTokensFromChars
} from '../agent/efficiency/tokens.js';

export type ContextPackageGoal = {
  id: string;
  statement: string;
  related_context: string[];
};

export type ComponentCatalogEntry = {
  id: string;
  name: string;
  type: string;
  location: { path: string; module: string };
  purpose: { description: string; intent: string };
  metadata: { tags: string[] };
};

export type RetrievalWeights = {
  core_type: number;
  core_applies: number;
  goal: number;
  component: number;
  task_token: number;
  related: number;
};

export const LEGACY_RETRIEVAL_WEIGHTS: RetrievalWeights = {
  core_type: 100,
  core_applies: 60,
  goal: 90,
  component: 70,
  task_token: 10,
  related: 30
};

export const DEFAULT_RETRIEVAL_WEIGHTS: RetrievalWeights = {
  core_type: 90,
  core_applies: 50,
  goal: 95,
  component: 70,
  task_token: 30,
  related: 30
};

export type RetrievalStrategy = 'legacy' | 'hybrid-v2' | 'adaptive-v1' | 'adaptive-v2';

export type AdaptiveTaskFamily =
  | 'setup'
  | 'refactor'
  | 'debugging'
  | 'release'
  | 'extension'
  | 'sdk'
  | 'analytics'
  | 'sharing'
  | 'architecture'
  | 'retrieval'
  | 'general';

export type AdaptiveV1Diagnostics = {
  task_family: AdaptiveTaskFamily;
  inferred_components: string[];
  inferred_tokens: string[];
};

export type AdaptiveV2Diagnostics = AdaptiveV1Diagnostics & {
  feedback_model_applied: boolean;
  feedback_model_inputs_sha256?: string;
  feedback_global_mean?: number;
};

export type HybridV2Settings = {
  lexical_rarity_boost: number;
  related_proximity_boost: number;
};

export const LEGACY_HYBRID_V2_SETTINGS: HybridV2Settings = {
  lexical_rarity_boost: 1.5,
  related_proximity_boost: 1.1
};

export const DEFAULT_HYBRID_V2_SETTINGS: HybridV2Settings = {
  lexical_rarity_boost: 1.8,
  related_proximity_boost: 1.3
};

export const DEFAULT_ACCEPTANCE_WEIGHT = 100;

export type RetrievalDefaults = {
  layer: number;
  budgetChars: number;
  maxUnits: number;
  strategy: RetrievalStrategy;
};

export const LEGACY_RETRIEVAL_DEFAULTS: RetrievalDefaults = {
  layer: 3,
  budgetChars: 4000,
  maxUnits: 20,
  strategy: 'legacy'
};

export const DEFAULT_RETRIEVAL_DEFAULTS: RetrievalDefaults = {
  layer: 3,
  budgetChars: 6000,
  maxUnits: 20,
  strategy: 'hybrid-v2'
};

export type ContextPackageScoreContribution = {
  reason: string;
  delta: number;
  normalized?: number;
};

export type ContextPackageExclusionReason = 'deprecated' | 'budget' | 'max_units' | 'not_matched';

export type ContextPackageExclusion = {
  id: string;
  reason: ContextPackageExclusionReason;
};

export type ContextPackageUnit = {
  unit: ParsedContextUnit;
  summary: string;
  why: string[];
  score: number;
  cost_chars: number;
  score_breakdown?: ContextPackageScoreContribution[];
};

export type ContextPackageDiagnostics = {
  strategy: RetrievalStrategy;
  weights: RetrievalWeights;
  hybrid_v2?: HybridV2Settings;
  adaptive_v1?: AdaptiveV1Diagnostics;
  adaptive_v2?: AdaptiveV2Diagnostics;
  exclusions: ContextPackageExclusion[];
};

export type ContextPackageExplanationUnit = {
  id: string;
  score: number;
  cost_chars: number;
  why: string[];
  contributions: ContextPackageScoreContribution[];
};

export type ContextPackageTokenBudget = {
  requested: number;
  used: number;
  chars_per_token: number;
};

export type ContextPackageBudget = {
  chars: number;
  used: number;
  max_units: number;
  tokens?: ContextPackageTokenBudget;
};

export type ContextPackageCacheUsage = {
  cache_enabled: boolean;
  load_mode: 'snapshot' | 'filesystem';
  store_snapshot_cache_hit?: boolean;
  retrieval_corpus_cache_hit?: boolean;
  context_index_cache_hit?: boolean;
};

export type ContextPackageSupplementalSourceKind =
  | 'run_trace'
  | 'optimization_report'
  | 'patch_diff'
  | 'validation_failure'
  | 'imported_session'
  | 'code_file'
  | 'doc';

export type ContextPackageSupplementalSource = {
  id: string;
  kind: ContextPackageSupplementalSourceKind;
  title: string;
  summary: string;
  path?: string;
  tokens_hint?: number;
  score?: number;
};

export type ContextPackageExplanation = {
  strategy: RetrievalStrategy;
  layer: number;
  budget: ContextPackageBudget & { truncated: boolean };
  missing_context_ids: string[];
  selected_units: ContextPackageExplanationUnit[];
  exclusions: ContextPackageExclusion[];
  adaptive_v1?: AdaptiveV1Diagnostics;
  adaptive_v2?: AdaptiveV2Diagnostics;
};

export type ContextPackage = {
  task?: string;
  strategy: RetrievalStrategy;
  goals: Array<{ id: string; statement: string }>;
  components: string[];
  budget: ContextPackageBudget;
  truncated: boolean;
  missing_context_ids: string[];
  units: ContextPackageUnit[];
  diagnostics?: ContextPackageDiagnostics;
  explanation?: ContextPackageExplanation;
  cache?: ContextPackageCacheUsage;
  supplemental_sources?: ContextPackageSupplementalSource[];
};

export type ContextPackagePlanUnit = {
  id: string;
  summary: string;
  why: string[];
  score: number;
  cost_chars: number;
  score_breakdown?: ContextPackageScoreContribution[];
};

export type ContextPackagePlan = {
  task?: string;
  strategy: RetrievalStrategy;
  goals: Array<{ id: string; statement: string }>;
  components: string[];
  budget: ContextPackageBudget;
  truncated: boolean;
  missing_context_ids: string[];
  units: ContextPackagePlanUnit[];
  diagnostics?: ContextPackageDiagnostics;
  explanation?: ContextPackageExplanation;
  cache?: ContextPackageCacheUsage;
};

type Candidate = {
  unit: ParsedContextUnit;
  score: number;
  why: Set<string>;
  breakdown: Map<string, number>;
  task_tokens: Set<string>;
  task_signal: number;
  anchor: boolean;
};

export type RetrievalHaystackCache = Map<string, string>;

export type RetrievalCorpusIndex = {
  token_postings: Map<string, string[]>;
  component_postings: Map<string, string[]>;
  core_type_ids: Map<string, string[]>;
  broad_applies_ids: string[];
};

export type RetrievalCorpusCaches = {
  haystackCache: RetrievalHaystackCache;
  token_df: Map<string, number>;
  related_graph: Map<string, string[]>;
  cost_chars_by_id: Map<string, number>;
  doc_len_by_id: Map<string, number>;
  index: RetrievalCorpusIndex;
};

export type BuildContextPackageOptions = {
  units: ParsedContextUnit[];
  task?: string;
  goals?: ContextPackageGoal[];
  components?: string[];
  componentCatalog?: ComponentCatalogEntry[];
  layer?: number;
  budgetChars?: number;
  budgetTokens?: number;
  maxUnits?: number;
  includeDeprecated?: boolean;
  weights?: Partial<RetrievalWeights>;
  strategy?: RetrievalStrategy;
  hybridV2?: Partial<HybridV2Settings>;
  diagnostics?: boolean;
  explain?: boolean;
  haystackCache?: RetrievalHaystackCache;
  tokenDocumentFrequency?: Map<string, number>;
  relatedGraph?: Map<string, string[]>;
  costCharsById?: Map<string, number>;
  corpusIndex?: RetrievalCorpusIndex;
  acceptanceModel?: AcceptanceModel;
  acceptanceWeight?: number;
};

const LAYER1_CORE_TYPES = ['purpose', 'principle', 'definition', 'invariant'] as const;
const LAYER1_BROAD_APPLIES_TO = ['all_work', 'all_agent_actions', 'all_documents'] as const;
const SUPPORTING_TASK_MATCH_MULTIPLIER = 0.35;
const SUPPORTING_TASK_PHRASE_MULTIPLIER = 0.6;
const SHALLOW_TASK_MATCH_PENALTY_MULTIPLIER = 1.35;
const ZERO_MATCH_CORE_PENALTY_MULTIPLIER = 0.35;
const LOW_SIGNAL_TASK_CONTRIBUTION_THRESHOLD = 8;
const LOW_SIGNAL_PRUNE_MIN_STRONG_CANDIDATES = 2;
const TYPE_INTENT_BONUS_MULTIPLIER = 0.8;
const TYPE_INTENT_MISMATCH_PENALTY_MULTIPLIER = 1.5;
const LOW_SIGNAL_TASK_TOKENS = new Set([
  'a',
  'acros',
  'an',
  'and',
  'are',
  'as',
  'at',
  'aware',
  'behavior',
  'be',
  'before',
  'between',
  'bootstrap',
  'but',
  'by',
  'can',
  'cod',
  'coding',
  'command',
  'could',
  'current',
  'did',
  'detection',
  'do',
  'does',
  'during',
  'for',
  'from',
  'guidance',
  'had',
  'has',
  'have',
  'how',
  'in',
  'into',
  'is',
  'it',
  'its',
  'local',
  'new',
  'note',
  'no',
  'of',
  'old',
  'on',
  'or',
  'preserv',
  'run',
  'should',
  'solo',
  'that',
  'the',
  'their',
  'there',
  'these',
  'they',
  'this',
  'those',
  'through',
  'to',
  'together',
  'update',
  'use',
  'want',
  'was',
  'were',
  'what',
  'when',
  'where',
  'which',
  'while',
  'workflow',
  'who',
  'why',
  'with',
  'without',
  'would'
]);

function collapseWhitespace(text: string): string {
  return text.replaceAll(/\s+/g, ' ').trim();
}

function summarizeStatement(statement: string, maxLen: number): string {
  const line = collapseWhitespace(statement);
  if (line.length <= maxLen) return line;
  return `${line.slice(0, Math.max(0, maxLen - 3)).trimEnd()}...`;
}

function buildPrimaryHaystack(unit: ParsedContextUnit): string {
  const parts: string[] = [
    unit.id,
    unit.type,
    unit.scope.level,
    ...unit.scope.components,
    ...unit.scope.applies_to,
    unit.statement,
    unit.rationale,
    ...unit.tags,
    ...unit.related
  ];
  return parts.join('\n').toLowerCase();
}

function buildSupportingHaystack(unit: ParsedContextUnit): string {
  const parts: string[] = [
    ...unit.source.references,
    unit.evidence.details,
    unit.validity.state,
    unit.validity.reviewed,
    unit.last_reviewed,
    unit.confidence
  ];
  return parts.join('\n').toLowerCase();
}

function buildHaystack(unit: ParsedContextUnit): string {
  const primary = buildPrimaryHaystack(unit);
  const supporting = buildSupportingHaystack(unit);
  return [primary, supporting].filter(Boolean).join('\n');
}

function buildMetadataTokenSet(unit: ParsedContextUnit): Set<string> {
  const tokens = new Set<string>();
  const addAll = (values: string[]): void => {
    for (const value of values) {
      for (const token of extractTokens(value)) tokens.add(token);
    }
  };

  addAll([unit.type]);
  addAll(unit.tags);
  addAll(unit.scope.applies_to);
  addAll(unit.scope.components);
  return tokens;
}

export function precomputeRetrievalHaystacks(units: ParsedContextUnit[]): RetrievalHaystackCache {
  const cache: RetrievalHaystackCache = new Map();
  for (const unit of units) {
    cache.set(unit.id, buildHaystack(unit));
  }
  return cache;
}

function extractOrderedCanonicalTokens(text: string): string[] {
  return tokenizeOrdered(text);
}

function extractTokens(text: string): string[] {
  return tokenizeUnique(text);
}

const REQUESTABLE_UNIT_TYPE_TOKENS = new Set([
  'architecture',
  'assumption',
  'boundary',
  'constraint',
  'decision',
  'definition',
  'intent',
  'invariant',
  'principle',
  'process',
  'purpose',
  'tradeoff'
]);

const RETRIEVAL_TASK_TOKEN_ALIASES = new Map<string, string[]>([
  ['benchmark', ['metric']],
  ['contexto', ['context']],
  ['performance', ['metric']]
]);

function canonicalizeTextForMatching(text: string): string {
  return tokenizeOrdered(text).join(' ');
}

function expandTaskTokensWithAliases(tokens: string[]): string[] {
  const expanded: string[] = [];
  for (const token of tokens) {
    expanded.push(token);
    const aliases = RETRIEVAL_TASK_TOKEN_ALIASES.get(token) ?? [];
    if (aliases.length > 0) {
      expanded.pop();
      for (const alias of aliases) expanded.push(alias);
    }
  }
  return expanded;
}

function isLowSignalTaskToken(token: string): boolean {
  return LOW_SIGNAL_TASK_TOKENS.has(token);
}

function buildTaskTokenSignalMap(
  taskTokens: string[],
  tokenDocumentFrequency: ReadonlyMap<string, number>,
  docCount: number
): Map<string, number> {
  const idfByToken = new Map<string, number>();
  let maxIdf = 1;
  for (const token of taskTokens) {
    const dfValue = tokenDocumentFrequency.get(token) ?? 0;
    const idf = Math.log((docCount + 1) / (dfValue + 1)) + 1;
    idfByToken.set(token, idf);
    if (idf > maxIdf) maxIdf = idf;
  }

  const denominator = maxIdf - 1;
  const signalByToken = new Map<string, number>();
  for (const [token, idf] of idfByToken.entries()) {
    const signal = denominator > 0 ? Math.max(0, (idf - 1) / denominator) : 1;
    signalByToken.set(token, signal);
  }
  return signalByToken;
}

function scoreTaskTokens(
  tokens: Iterable<string>,
  signalByToken: ReadonlyMap<string, number>
): number {
  let total = 0;
  for (const token of tokens) {
    total += signalByToken.get(token) ?? 1;
  }
  return total;
}

function scoreTaskPhrase(phrase: string, signalByToken: ReadonlyMap<string, number>): number {
  const parts = phrase.split(' ').filter(Boolean);
  if (parts.length === 0) return 0;
  return scoreTaskTokens(parts, signalByToken) / parts.length;
}

function isHighSignalTaskPhrase(
  phrase: string,
  signalByToken: ReadonlyMap<string, number>,
  minSignal = 0.5
): boolean {
  return scoreTaskPhrase(phrase, signalByToken) >= minSignal;
}

function orderTaskTokensBySignal(
  tokens: string[],
  signalByToken: ReadonlyMap<string, number>
): string[] {
  return tokens
    .slice()
    .sort(
      (a, b) => (signalByToken.get(b) ?? 0) - (signalByToken.get(a) ?? 0) || a.localeCompare(b)
    );
}

function orderTaskPhrasesBySignal(
  phrases: string[],
  signalByToken: ReadonlyMap<string, number>
): string[] {
  return phrases.slice().sort((a, b) => {
    const delta = scoreTaskPhrase(b, signalByToken) - scoreTaskPhrase(a, signalByToken);
    return delta || a.localeCompare(b);
  });
}

export function tokenizeRetrievalText(text: string): string[] {
  return tokenizeUnique(text);
}

export function canonicalizeRetrievalText(text: string): string {
  return tokenizeOrdered(text).join(' ');
}

function buildTaskPhrases(tokens: string[]): string[] {
  if (tokens.length < 2) return [];
  const phrases = new Set<string>();
  for (let i = 0; i < tokens.length - 1; i++) {
    const a = tokens[i];
    const b = tokens[i + 1];
    if (a && b) phrases.add(`${a} ${b}`);
    const c = tokens[i + 2];
    if (a && b && c) phrases.add(`${a} ${b} ${c}`);
  }
  return [...phrases];
}

function isTaskContributionReason(reason: string): boolean {
  return (
    reason.startsWith('task:') ||
    reason.startsWith('task_phrase:') ||
    reason.startsWith('task_metadata:') ||
    reason.startsWith('task_support:') ||
    reason.startsWith('task_support_phrase:') ||
    reason.startsWith('task_type:')
  );
}

function sumPositiveBreakdownContributions(
  breakdown: ReadonlyMap<string, number>,
  predicate: (reason: string) => boolean
): number {
  let total = 0;
  for (const [reason, delta] of breakdown.entries()) {
    if (delta <= 0 || !predicate(reason)) continue;
    total += delta;
  }
  return total;
}

function getTaskContributionTotal(candidate: Candidate): number {
  return sumPositiveBreakdownContributions(candidate.breakdown, isTaskContributionReason);
}

function hasTaskPhraseReason(reasons: Iterable<string>): boolean {
  for (const reason of reasons) {
    if (reason.startsWith('task_phrase:') || reason.startsWith('task_support_phrase:')) {
      return true;
    }
  }
  return false;
}

function hasStrongTaskFocus(candidate: Candidate): boolean {
  return (
    candidate.task_tokens.size >= 2 ||
    hasTaskPhraseReason(candidate.why) ||
    getTaskContributionTotal(candidate) >= LOW_SIGNAL_TASK_CONTRIBUTION_THRESHOLD
  );
}

function hasMultiTokenTaskFocus(candidate: Candidate): boolean {
  return candidate.task_tokens.size >= 2 || hasTaskPhraseReason(candidate.why);
}

function addContribution(candidate: Candidate, delta: number, reason: string): void {
  candidate.score += delta;
  candidate.why.add(reason);
  candidate.breakdown.set(reason, (candidate.breakdown.get(reason) ?? 0) + delta);
}

function upsertCandidate(
  candidates: Map<string, Candidate>,
  unit: ParsedContextUnit,
  scoreDelta: number,
  reason: string,
  options?: { markAnchor?: boolean; taskTokens?: string[]; taskSignalDelta?: number }
): void {
  const existing = candidates.get(unit.id);
  if (!existing) {
    const breakdown = new Map<string, number>();
    breakdown.set(reason, scoreDelta);
    const taskTokens = new Set<string>(options?.taskTokens ?? []);
    candidates.set(unit.id, {
      unit,
      score: scoreDelta,
      why: new Set([reason]),
      breakdown,
      task_tokens: taskTokens,
      task_signal: options?.taskSignalDelta ?? 0,
      anchor: options?.markAnchor ?? false
    });
    return;
  }
  addContribution(existing, scoreDelta, reason);
  if (options?.markAnchor) existing.anchor = true;
  for (const token of options?.taskTokens ?? []) existing.task_tokens.add(token);
  existing.task_signal += options?.taskSignalDelta ?? 0;
}

function resolveWeights(overrides?: Partial<RetrievalWeights>): RetrievalWeights {
  const merged: RetrievalWeights = {
    core_type: overrides?.core_type ?? DEFAULT_RETRIEVAL_WEIGHTS.core_type,
    core_applies: overrides?.core_applies ?? DEFAULT_RETRIEVAL_WEIGHTS.core_applies,
    goal: overrides?.goal ?? DEFAULT_RETRIEVAL_WEIGHTS.goal,
    component: overrides?.component ?? DEFAULT_RETRIEVAL_WEIGHTS.component,
    task_token: overrides?.task_token ?? DEFAULT_RETRIEVAL_WEIGHTS.task_token,
    related: overrides?.related ?? DEFAULT_RETRIEVAL_WEIGHTS.related
  };
  for (const [key, value] of Object.entries(merged)) {
    if (!Number.isFinite(value)) {
      throw new Error(`Invalid weight ${key}=${String(value)}; expected a finite number`);
    }
  }
  return merged;
}

function resolveStrategy(strategy?: string): RetrievalStrategy {
  const value = (strategy ?? DEFAULT_RETRIEVAL_DEFAULTS.strategy).trim().toLowerCase();
  if (
    value === 'legacy' ||
    value === 'hybrid-v2' ||
    value === 'adaptive-v1' ||
    value === 'adaptive-v2'
  ) {
    return value;
  }
  throw new Error(
    `Invalid strategy ${strategy}; expected legacy|hybrid-v2|adaptive-v1|adaptive-v2`
  );
}

function resolveHybridSettings(overrides?: Partial<HybridV2Settings>): HybridV2Settings {
  const merged: HybridV2Settings = {
    lexical_rarity_boost:
      overrides?.lexical_rarity_boost ?? DEFAULT_HYBRID_V2_SETTINGS.lexical_rarity_boost,
    related_proximity_boost:
      overrides?.related_proximity_boost ?? DEFAULT_HYBRID_V2_SETTINGS.related_proximity_boost
  };
  for (const [key, value] of Object.entries(merged)) {
    if (!Number.isFinite(value) || value < 0) {
      throw new Error(
        `Invalid hybrid setting ${key}=${String(value)}; expected a non-negative number`
      );
    }
  }
  return merged;
}

function dedupeAndSortExclusions(exclusions: ContextPackageExclusion[]): ContextPackageExclusion[] {
  const seen = new Set<string>();
  const unique: ContextPackageExclusion[] = [];
  for (const item of exclusions) {
    const key = `${item.id}::${item.reason}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(item);
  }
  unique.sort((a, b) => a.id.localeCompare(b.id) || a.reason.localeCompare(b.reason));
  return unique;
}

function computeTokenDocumentFrequency(
  units: ParsedContextUnit[],
  haystackCache: RetrievalHaystackCache
): Map<string, number> {
  const df = new Map<string, number>();
  for (const unit of units) {
    const haystack = haystackCache.get(unit.id) ?? buildHaystack(unit);
    const tokens = new Set(extractTokens(haystack));
    for (const token of tokens) {
      df.set(token, (df.get(token) ?? 0) + 1);
    }
  }
  return df;
}

function inferAdaptiveTaskFamily(taskTokens: string[]): AdaptiveTaskFamily {
  const hasAny = (...tokens: string[]): boolean =>
    tokens.some((token) => taskTokens.includes(token));
  if (hasAny('debug', 'debugging', 'failed', 'failure', 'error')) return 'debugging';
  if (hasAny('refactor', 'rewrite', 'cleanup')) return 'refactor';
  if (hasAny('release', 'publish', 'changelog', 'version')) return 'release';
  if (hasAny('vscode', 'extension', 'editor')) return 'extension';
  if (hasAny('sdk', 'provider', 'programmatic', 'runtime')) return 'sdk';
  if (hasAny('metrics', 'observability', 'analytics')) return 'analytics';
  if (hasAny('bundle', 'sharing', 'import', 'export', 'handoff')) return 'sharing';
  if (hasAny('architecture', 'component', 'dependency', 'module')) return 'architecture';
  if (hasAny('retrieval', 'package', 'semsearch', 'context')) return 'retrieval';
  if (hasAny('setup', 'bootstrap', 'onboarding', 'start')) return 'setup';
  return 'general';
}

export function inferComponentsFromCatalog(
  taskTokens: string[],
  componentCatalog: ComponentCatalogEntry[],
  options?: { limit?: number }
): { inferred: string[]; viaTokens: string[] } {
  if (taskTokens.length === 0 || componentCatalog.length === 0) {
    return { inferred: [], viaTokens: [] };
  }
  const limit = Math.max(1, options?.limit ?? 3);
  const inferred = new Set<string>();
  const viaTokens = new Set<string>();
  const ranked = componentCatalog
    .map((component) => {
      const haystack = [
        component.id,
        component.name,
        component.type,
        component.location.module,
        component.location.path,
        component.purpose.description,
        component.purpose.intent,
        ...component.metadata.tags
      ].join('\n');
      const tokens = new Set(extractTokens(haystack));
      const matched = taskTokens.filter((token) => tokens.has(token));
      return {
        id: component.id,
        matched,
        score: matched.length
      };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, limit);

  for (const item of ranked) {
    inferred.add(item.id);
    for (const token of item.matched) {
      viaTokens.add(token);
    }
  }
  return {
    inferred: [...inferred].sort((a, b) => a.localeCompare(b)),
    viaTokens: [...viaTokens].sort((a, b) => a.localeCompare(b))
  };
}

function adaptiveWeightDeltas(family: AdaptiveTaskFamily): Partial<RetrievalWeights> {
  switch (family) {
    case 'debugging':
      return { component: 35, task_token: 15, related: 20, goal: 20 };
    case 'refactor':
      return { component: 30, task_token: 12, related: 15, goal: 15 };
    case 'release':
      return { core_type: 15, core_applies: 10, goal: 20, component: 25 };
    case 'extension':
      return { component: 45, task_token: 18, related: 20 };
    case 'sdk':
      return { component: 45, task_token: 18, related: 20 };
    case 'analytics':
      return { component: 35, task_token: 14, related: 20 };
    case 'sharing':
      return { component: 35, task_token: 14, related: 20 };
    case 'architecture':
      return { component: 40, task_token: 14, related: 20 };
    case 'retrieval':
      return { component: 30, task_token: 18, related: 25 };
    case 'setup':
      return { core_type: 15, core_applies: 15, goal: 20, component: 20 };
    case 'general':
    default:
      return { component: 15, task_token: 5, related: 10 };
  }
}

function resolveAcceptanceWeight(raw: number | undefined): number {
  const fallback = DEFAULT_ACCEPTANCE_WEIGHT;
  const value = raw ?? fallback;
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`Invalid acceptanceWeight ${String(raw)}; expected a non-negative number`);
  }
  return value;
}

function normalizeFeatureKey(value: string): string {
  return value.trim().toLowerCase();
}

function addAcceptanceModelContributions(options: {
  candidates: Map<string, Candidate>;
  model: AcceptanceModel;
  weight: number;
}): void {
  const baseline = options.model.global.mean;
  for (const candidate of options.candidates.values()) {
    const unit = candidate.unit;
    const score = scoreAcceptancePrior(options.model, {
      unitId: unit.id,
      unitType: unit.type,
      components: unit.scope.components.map((component) => normalizeFeatureKey(component)),
      tags: unit.tags.map((tag) => normalizeFeatureKey(tag))
    });

    if (score.breakdown.unit !== undefined) {
      const delta = (score.breakdown.unit - baseline) * options.weight * 0.6;
      if (delta !== 0) addContribution(candidate, delta, 'feedback:unit_posterior');
    }
    if (score.breakdown.type !== undefined) {
      const delta = (score.breakdown.type - baseline) * options.weight * 0.2;
      if (delta !== 0) addContribution(candidate, delta, 'feedback:type_prior');
    }
    if (score.breakdown.components.length > 0) {
      const avg =
        score.breakdown.components.reduce((sum, entry) => sum + entry.score, 0) /
        score.breakdown.components.length;
      const delta = (avg - baseline) * options.weight * 0.15;
      if (delta !== 0) addContribution(candidate, delta, 'feedback:component_prior');
    }
    if (score.breakdown.tags.length > 0) {
      const avg =
        score.breakdown.tags.reduce((sum, entry) => sum + entry.score, 0) /
        score.breakdown.tags.length;
      const delta = (avg - baseline) * options.weight * 0.05;
      if (delta !== 0) addContribution(candidate, delta, 'feedback:tag_prior');
    }
  }
}

function cloneAdaptiveDiagnostics<T extends AdaptiveV1Diagnostics | AdaptiveV2Diagnostics>(
  diagnostics: T
): T {
  const base = {
    task_family: diagnostics.task_family,
    inferred_components: [...diagnostics.inferred_components],
    inferred_tokens: [...diagnostics.inferred_tokens]
  };
  if ('feedback_model_applied' in diagnostics) {
    return {
      ...base,
      feedback_model_applied: diagnostics.feedback_model_applied,
      ...(diagnostics.feedback_model_inputs_sha256
        ? { feedback_model_inputs_sha256: diagnostics.feedback_model_inputs_sha256 }
        : {}),
      ...(diagnostics.feedback_global_mean !== undefined
        ? { feedback_global_mean: diagnostics.feedback_global_mean }
        : {})
    } as T;
  }
  return base as T;
}

function buildRelatedGraph(units: ParsedContextUnit[]): Map<string, string[]> {
  const byId = new Set(units.map((u) => u.id));
  const graph = new Map<string, Set<string>>();
  for (const unit of units) {
    const neighbors = graph.get(unit.id) ?? new Set<string>();
    for (const relatedId of unit.related) {
      if (!byId.has(relatedId)) continue;
      neighbors.add(relatedId);
      const reverse = graph.get(relatedId) ?? new Set<string>();
      reverse.add(unit.id);
      graph.set(relatedId, reverse);
    }
    graph.set(unit.id, neighbors);
  }
  const out = new Map<string, string[]>();
  for (const [id, neighbors] of graph.entries()) {
    out.set(
      id,
      [...neighbors].sort((a, b) => a.localeCompare(b))
    );
  }
  return out;
}

function addPosting(postings: Map<string, Set<string>>, key: string, unitId: string): void {
  const normalized = key.trim().toLowerCase();
  if (!normalized) return;
  const next = postings.get(normalized) ?? new Set<string>();
  next.add(unitId);
  postings.set(normalized, next);
}

function finalizePostings(postings: Map<string, Set<string>>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const [key, values] of postings.entries()) {
    out.set(
      key,
      [...values].sort((a, b) => a.localeCompare(b))
    );
  }
  return out;
}

function buildRetrievalCorpusIndex(
  units: ParsedContextUnit[],
  haystackCache: RetrievalHaystackCache
): RetrievalCorpusIndex {
  const tokenPostings = new Map<string, Set<string>>();
  const componentPostings = new Map<string, Set<string>>();
  const coreTypeIds = new Map<string, Set<string>>();
  const broadAppliesIds = new Set<string>();
  const coreTypeSet = new Set<string>(LAYER1_CORE_TYPES);
  const broadAppliesSet = new Set<string>(LAYER1_BROAD_APPLIES_TO);

  for (const unit of units) {
    const haystack = haystackCache.get(unit.id) ?? buildHaystack(unit);
    for (const token of extractTokens(haystack)) {
      addPosting(tokenPostings, token, unit.id);
    }
    for (const componentId of unit.scope.components) {
      addPosting(componentPostings, componentId, unit.id);
    }
    if (coreTypeSet.has(unit.type)) {
      addPosting(coreTypeIds, unit.type, unit.id);
    }
    if (unit.scope.applies_to.some((value) => broadAppliesSet.has(value))) {
      broadAppliesIds.add(unit.id);
    }
  }

  return {
    token_postings: finalizePostings(tokenPostings),
    component_postings: finalizePostings(componentPostings),
    core_type_ids: finalizePostings(coreTypeIds),
    broad_applies_ids: [...broadAppliesIds].sort((a, b) => a.localeCompare(b))
  };
}

export function precomputeRetrievalCorpusIndex(
  units: ParsedContextUnit[],
  options?: { includeDeprecated?: boolean; haystackCache?: RetrievalHaystackCache }
): RetrievalCorpusIndex {
  const includeDeprecated = options?.includeDeprecated ?? false;
  const eligibleUnits = includeDeprecated
    ? units
    : units.filter((unit) => unit.validity.state !== 'deprecated');
  const haystackCache = options?.haystackCache ?? precomputeRetrievalHaystacks(eligibleUnits);
  return buildRetrievalCorpusIndex(eligibleUnits, haystackCache);
}

export function precomputeRetrievalCorpusCaches(
  units: ParsedContextUnit[],
  options?: { includeDeprecated?: boolean }
): RetrievalCorpusCaches {
  const includeDeprecated = options?.includeDeprecated ?? false;
  const eligibleUnits = includeDeprecated
    ? units
    : units.filter((unit) => unit.validity.state !== 'deprecated');
  const haystackCache = precomputeRetrievalHaystacks(eligibleUnits);
  const tokenDf = computeTokenDocumentFrequency(eligibleUnits, haystackCache);
  const relatedGraph = buildRelatedGraph(eligibleUnits);
  const costCharsById = new Map<string, number>();
  const docLenById = new Map<string, number>();
  for (const unit of eligibleUnits) {
    costCharsById.set(unit.id, formatContextUnitAsYaml(unit).length);
    const haystack = haystackCache.get(unit.id);
    if (haystack) {
      docLenById.set(unit.id, tokenizeOrdered(haystack).length);
    }
  }
  const index = buildRetrievalCorpusIndex(eligibleUnits, haystackCache);
  return {
    haystackCache: haystackCache,
    token_df: tokenDf,
    related_graph: relatedGraph,
    cost_chars_by_id: costCharsById,
    doc_len_by_id: docLenById,
    index
  };
}

function minDistanceToAnchors(
  graph: Map<string, string[]>,
  startId: string,
  anchors: Set<string>,
  maxDepth = 6
): number | undefined {
  if (anchors.has(startId)) return 0;
  const visited = new Set<string>([startId]);
  const queue: Array<{ id: string; depth: number }> = [{ id: startId, depth: 0 }];
  while (queue.length > 0) {
    const next = queue.shift();
    if (!next) break;
    if (next.depth >= maxDepth) continue;
    const neighbors = graph.get(next.id) ?? [];
    for (const neighbor of neighbors) {
      if (visited.has(neighbor)) continue;
      if (anchors.has(neighbor)) return next.depth + 1;
      visited.add(neighbor);
      queue.push({ id: neighbor, depth: next.depth + 1 });
    }
  }
  return undefined;
}

function normalizeBreakdown(breakdown: Map<string, number>): ContextPackageScoreContribution[] {
  const raw = [...breakdown.entries()].map(([reason, delta]) => ({ reason, delta }));
  const total = raw.reduce((sum, item) => sum + Math.abs(item.delta), 0);
  const denominator = total > 0 ? total : 1;
  return raw
    .map((item) => ({ ...item, normalized: item.delta / denominator }))
    .sort((a, b) => b.delta - a.delta || a.reason.localeCompare(b.reason));
}

export function buildContextPackage(options: BuildContextPackageOptions): ContextPackage {
  const layer = options.layer ?? DEFAULT_RETRIEVAL_DEFAULTS.layer;
  if (![1, 2, 3, 4].includes(layer)) {
    throw new Error(`Invalid layer ${layer}; expected 1..4`);
  }

  if (
    options.budgetTokens !== undefined &&
    (!Number.isFinite(options.budgetTokens) || options.budgetTokens <= 0)
  ) {
    throw new Error(
      `Invalid budgetTokens ${String(options.budgetTokens)}; expected a positive number`
    );
  }

  const budgetChars =
    options.budgetTokens !== undefined
      ? estimateCharsForTokens(options.budgetTokens, DEFAULT_CHARS_PER_TOKEN)
      : (options.budgetChars ?? DEFAULT_RETRIEVAL_DEFAULTS.budgetChars);
  if (!Number.isFinite(budgetChars) || budgetChars <= 0) {
    throw new Error(`Invalid budgetChars ${budgetChars}; expected a positive number`);
  }

  const maxUnits = options.maxUnits ?? DEFAULT_RETRIEVAL_DEFAULTS.maxUnits;
  if (!Number.isFinite(maxUnits) || maxUnits <= 0) {
    throw new Error(`Invalid maxUnits ${maxUnits}; expected a positive number`);
  }

  const includeDeprecated = options.includeDeprecated ?? false;
  const explainEnabled = options.explain ?? false;
  const diagnosticsEnabled = (options.diagnostics ?? false) || explainEnabled;
  const strategy = resolveStrategy(options.strategy);
  const usesAdaptiveFamily = strategy === 'adaptive-v1' || strategy === 'adaptive-v2';
  const usesHybridBoosts = strategy === 'hybrid-v2' || strategy === 'adaptive-v2';
  let weights = resolveWeights(options.weights);
  const hybrid = resolveHybridSettings(options.hybridV2);
  const acceptanceWeight = resolveAcceptanceWeight(options.acceptanceWeight);

  const task = options.task?.trim() || undefined;
  const goals = options.goals ?? [];
  const components = (options.components ?? []).map((c) => c.trim()).filter(Boolean);

  const eligibleUnits = includeDeprecated
    ? options.units
    : options.units.filter((u) => u.validity.state !== 'deprecated');
  const byId = new Map(eligibleUnits.map((u) => [u.id, u]));
  const corpusIndex = options.corpusIndex;
  const exclusions: ContextPackageExclusion[] = [];
  if (!includeDeprecated && diagnosticsEnabled) {
    for (const unit of options.units) {
      if (unit.validity.state === 'deprecated') {
        exclusions.push({ id: unit.id, reason: 'deprecated' });
      }
    }
  }

  const missingContextIds: string[] = [];
  const candidates = new Map<string, Candidate>();
  const haystackCache = options.haystackCache ?? precomputeRetrievalHaystacks(eligibleUnits);
  const canonicalHaystackCache = new Map<string, string>();
  const haystackTokenSetCache = new Map<string, Set<string>>();
  const primaryHaystackCache = new Map<string, string>();
  const primaryCanonicalHaystackCache = new Map<string, string>();
  const primaryHaystackTokenSetCache = new Map<string, Set<string>>();
  const supportingHaystackCache = new Map<string, string>();
  const supportingCanonicalHaystackCache = new Map<string, string>();
  const supportingHaystackTokenSetCache = new Map<string, Set<string>>();
  const metadataTokenSetCache = new Map<string, Set<string>>();
  const unitTypeTokenSetCache = new Map<string, Set<string>>();
  const getCanonicalHaystack = (unitId: string, haystack: string): string => {
    const cached = canonicalHaystackCache.get(unitId);
    if (cached !== undefined) return cached;
    const canonical = canonicalizeTextForMatching(haystack);
    canonicalHaystackCache.set(unitId, canonical);
    return canonical;
  };
  const getHaystackTokenSet = (unitId: string, haystack: string): Set<string> => {
    const cached = haystackTokenSetCache.get(unitId);
    if (cached) return cached;
    const tokens = new Set(extractTokens(haystack));
    haystackTokenSetCache.set(unitId, tokens);
    return tokens;
  };
  const getPrimaryHaystack = (unit: ParsedContextUnit): string => {
    const cached = primaryHaystackCache.get(unit.id);
    if (cached !== undefined) return cached;
    const haystack = buildPrimaryHaystack(unit);
    primaryHaystackCache.set(unit.id, haystack);
    return haystack;
  };
  const getPrimaryCanonicalHaystack = (unit: ParsedContextUnit): string => {
    const cached = primaryCanonicalHaystackCache.get(unit.id);
    if (cached !== undefined) return cached;
    const canonical = canonicalizeTextForMatching(getPrimaryHaystack(unit));
    primaryCanonicalHaystackCache.set(unit.id, canonical);
    return canonical;
  };
  const getPrimaryHaystackTokenSet = (unit: ParsedContextUnit): Set<string> => {
    const cached = primaryHaystackTokenSetCache.get(unit.id);
    if (cached) return cached;
    const tokens = new Set(extractTokens(getPrimaryHaystack(unit)));
    primaryHaystackTokenSetCache.set(unit.id, tokens);
    return tokens;
  };
  const getSupportingHaystack = (unit: ParsedContextUnit): string => {
    const cached = supportingHaystackCache.get(unit.id);
    if (cached !== undefined) return cached;
    const haystack = buildSupportingHaystack(unit);
    supportingHaystackCache.set(unit.id, haystack);
    return haystack;
  };
  const getSupportingCanonicalHaystack = (unit: ParsedContextUnit): string => {
    const cached = supportingCanonicalHaystackCache.get(unit.id);
    if (cached !== undefined) return cached;
    const canonical = canonicalizeTextForMatching(getSupportingHaystack(unit));
    supportingCanonicalHaystackCache.set(unit.id, canonical);
    return canonical;
  };
  const getSupportingHaystackTokenSet = (unit: ParsedContextUnit): Set<string> => {
    const cached = supportingHaystackTokenSetCache.get(unit.id);
    if (cached) return cached;
    const tokens = new Set(extractTokens(getSupportingHaystack(unit)));
    supportingHaystackTokenSetCache.set(unit.id, tokens);
    return tokens;
  };
  const getMetadataTokenSet = (unit: ParsedContextUnit): Set<string> => {
    const cached = metadataTokenSetCache.get(unit.id);
    if (cached) return cached;
    const tokens = buildMetadataTokenSet(unit);
    metadataTokenSetCache.set(unit.id, tokens);
    return tokens;
  };
  const getUnitTypeTokenSet = (unit: ParsedContextUnit): Set<string> => {
    const cached = unitTypeTokenSetCache.get(unit.id);
    if (cached) return cached;
    const tokens = new Set(extractTokens(unit.type));
    unitTypeTokenSetCache.set(unit.id, tokens);
    return tokens;
  };
  let effectiveLayer = layer;
  let effectiveComponents = components.slice();
  let adaptiveDiagnostics: AdaptiveV1Diagnostics | undefined;
  let adaptiveV2Diagnostics: AdaptiveV2Diagnostics | undefined;
  const usesSignalWeightedTaskMatching = strategy !== 'legacy';
  const rawOrderedTaskTokens = task ? extractOrderedCanonicalTokens(task) : [];
  const filteredTaskTokens = rawOrderedTaskTokens.filter((token) => !isLowSignalTaskToken(token));
  const orderedTaskTokens = usesSignalWeightedTaskMatching
    ? filteredTaskTokens.length > 0
      ? filteredTaskTokens
      : rawOrderedTaskTokens
    : rawOrderedTaskTokens;
  const taskTokens = [...new Set(expandTaskTokensWithAliases(orderedTaskTokens))];
  const taskPhrases = buildTaskPhrases(orderedTaskTokens);
  const tokenDocumentFrequency =
    taskTokens.length > 0
      ? (options.tokenDocumentFrequency ??
        computeTokenDocumentFrequency(eligibleUnits, haystackCache))
      : new Map<string, number>();
  const taskTokenSignals = usesSignalWeightedTaskMatching
    ? buildTaskTokenSignalMap(taskTokens, tokenDocumentFrequency, Math.max(1, eligibleUnits.length))
    : new Map(taskTokens.map((token) => [token, 1]));
  const totalTaskSignal = Math.max(1, scoreTaskTokens(taskTokens, taskTokenSignals));
  const requestedTypeTokens = new Set(
    taskTokens.filter((token) => REQUESTABLE_UNIT_TYPE_TOKENS.has(token))
  );

  if (usesAdaptiveFamily && taskTokens.length > 0) {
    const family = inferAdaptiveTaskFamily(taskTokens);
    const inferred = inferComponentsFromCatalog(taskTokens, options.componentCatalog ?? [], {
      limit: 3
    });
    const deltas = adaptiveWeightDeltas(family);
    weights = {
      core_type: weights.core_type + (deltas.core_type ?? 0),
      core_applies: weights.core_applies + (deltas.core_applies ?? 0),
      goal: weights.goal + (deltas.goal ?? 0),
      component: weights.component + (deltas.component ?? 0),
      task_token: weights.task_token + (deltas.task_token ?? 0),
      related: weights.related + (deltas.related ?? 0)
    };
    effectiveLayer = Math.max(layer, 4);
    effectiveComponents = [...new Set([...effectiveComponents, ...inferred.inferred])].sort(
      (a, b) => a.localeCompare(b)
    );
    adaptiveDiagnostics = {
      task_family: family,
      inferred_components: inferred.inferred,
      inferred_tokens: inferred.viaTokens
    };
    if (strategy === 'adaptive-v2') {
      adaptiveV2Diagnostics = {
        ...adaptiveDiagnostics,
        feedback_model_applied: false
      };
    }
  }

  if (effectiveLayer >= 1) {
    if (corpusIndex) {
      for (const coreType of LAYER1_CORE_TYPES) {
        const ids = corpusIndex.core_type_ids.get(coreType) ?? [];
        for (const id of ids) {
          const unit = byId.get(id);
          if (!unit) continue;
          upsertCandidate(candidates, unit, weights.core_type, `core:${coreType}`);
        }
      }
      for (const id of corpusIndex.broad_applies_ids) {
        const unit = byId.get(id);
        if (!unit) continue;
        upsertCandidate(candidates, unit, weights.core_applies, 'core:applies_to');
      }
    } else {
      const coreTypes = new Set<string>(LAYER1_CORE_TYPES);
      const broadAppliesTo = new Set<string>(LAYER1_BROAD_APPLIES_TO);

      for (const unit of eligibleUnits) {
        if (coreTypes.has(unit.type)) {
          upsertCandidate(candidates, unit, weights.core_type, `core:${unit.type}`);
        }
        if (unit.scope.applies_to.some((s) => broadAppliesTo.has(s))) {
          upsertCandidate(candidates, unit, weights.core_applies, 'core:applies_to');
        }
      }
    }
  }

  if (effectiveLayer >= 2 && goals.length > 0) {
    for (const goal of goals) {
      for (const ctxId of goal.related_context) {
        const unit = byId.get(ctxId);
        if (!unit) {
          missingContextIds.push(ctxId);
          continue;
        }
        upsertCandidate(candidates, unit, weights.goal, `goal:${goal.id}`, { markAnchor: true });
      }
    }
  }

  if (effectiveLayer >= 2 && effectiveComponents.length > 0) {
    const componentSet = new Set(effectiveComponents);
    if (corpusIndex) {
      for (const compId of componentSet) {
        const normalizedCompId = normalizeFeatureKey(compId);
        const unitIds =
          corpusIndex.component_postings.get(normalizedCompId) ??
          corpusIndex.component_postings.get(compId) ??
          [];
        const reason =
          usesAdaptiveFamily && !components.includes(compId)
            ? `adaptive:component_infer:${compId}`
            : `component:${compId}`;
        for (const unitId of unitIds) {
          const unit = byId.get(unitId);
          if (!unit) continue;
          upsertCandidate(candidates, unit, weights.component, reason, { markAnchor: true });
        }
      }
    } else {
      for (const unit of eligibleUnits) {
        for (const compId of unit.scope.components) {
          if (!componentSet.has(compId)) continue;
          const reason =
            usesAdaptiveFamily && !components.includes(compId)
              ? `adaptive:component_infer:${compId}`
              : `component:${compId}`;
          upsertCandidate(candidates, unit, weights.component, reason, { markAnchor: true });
        }
      }
    }
  }
  if (effectiveLayer >= 3 && taskTokens.length > 0) {
    const unitsForTaskMatch =
      corpusIndex && taskTokens.length > 0
        ? (() => {
            const matchedIds = new Set<string>();
            for (const token of taskTokens) {
              const ids = corpusIndex.token_postings.get(token) ?? [];
              for (const id of ids) matchedIds.add(id);
            }
            if (matchedIds.size === 0) return [] as ParsedContextUnit[];
            return eligibleUnits.filter((unit) => matchedIds.has(unit.id));
          })()
        : eligibleUnits;

    for (const unit of unitsForTaskMatch) {
      if (usesSignalWeightedTaskMatching) {
        const primaryHaystackTokenSet = getPrimaryHaystackTokenSet(unit);
        const primaryMatchedTokens = taskTokens.filter((token) =>
          primaryHaystackTokenSet.has(token)
        );
        const supportingHaystackTokenSet = getSupportingHaystackTokenSet(unit);
        const supportingMatchedTokens = taskTokens.filter(
          (token) => !primaryHaystackTokenSet.has(token) && supportingHaystackTokenSet.has(token)
        );
        const primaryCanonicalHaystack = getPrimaryCanonicalHaystack(unit);
        const primaryMatchedPhrases = taskPhrases.filter((phrase) =>
          primaryCanonicalHaystack.includes(phrase)
        );
        const supportingCanonicalHaystack = getSupportingCanonicalHaystack(unit);
        const supportingMatchedPhrases = taskPhrases.filter(
          (phrase) =>
            !primaryCanonicalHaystack.includes(phrase) &&
            supportingCanonicalHaystack.includes(phrase)
        );
        if (
          primaryMatchedTokens.length === 0 &&
          supportingMatchedTokens.length === 0 &&
          primaryMatchedPhrases.length === 0 &&
          supportingMatchedPhrases.length === 0
        ) {
          continue;
        }

        if (primaryMatchedTokens.length > 0) {
          const matchedTokenScore = scoreTaskTokens(primaryMatchedTokens, taskTokenSignals);
          upsertCandidate(
            candidates,
            unit,
            matchedTokenScore * weights.task_token,
            `task:${orderTaskTokensBySignal(primaryMatchedTokens, taskTokenSignals)
              .slice(0, 5)
              .join(',')}`,
            {
              markAnchor: true,
              taskTokens: primaryMatchedTokens,
              taskSignalDelta: matchedTokenScore
            }
          );

          const metadataTokenSet = getMetadataTokenSet(unit);
          const metadataMatchedTokens = primaryMatchedTokens.filter((token) =>
            metadataTokenSet.has(token)
          );
          if (metadataMatchedTokens.length > 0) {
            const metadataMatchScore = metadataMatchedTokens.reduce(
              (sum, token) => sum + Math.max(taskTokenSignals.get(token) ?? 1, 0.6),
              0
            );
            upsertCandidate(
              candidates,
              unit,
              metadataMatchScore * weights.task_token * 0.25,
              `task_metadata:${orderTaskTokensBySignal(metadataMatchedTokens, taskTokenSignals)
                .slice(0, 4)
                .join(',')}`,
              {
                markAnchor: true,
                taskTokens: metadataMatchedTokens,
                taskSignalDelta: metadataMatchScore
              }
            );
          }
        }
        if (supportingMatchedTokens.length > 0) {
          const supportingTokenScore = scoreTaskTokens(supportingMatchedTokens, taskTokenSignals);
          upsertCandidate(
            candidates,
            unit,
            supportingTokenScore * weights.task_token * SUPPORTING_TASK_MATCH_MULTIPLIER,
            `task_support:${orderTaskTokensBySignal(supportingMatchedTokens, taskTokenSignals)
              .slice(0, 5)
              .join(',')}`,
            {
              markAnchor: true,
              taskSignalDelta: supportingTokenScore * SUPPORTING_TASK_MATCH_MULTIPLIER
            }
          );
        }

        const highSignalPrimaryPhrases = primaryMatchedPhrases.filter((phrase) =>
          isHighSignalTaskPhrase(phrase, taskTokenSignals)
        );
        const primaryPhraseScore = highSignalPrimaryPhrases.reduce(
          (sum, phrase) => sum + scoreTaskPhrase(phrase, taskTokenSignals),
          0
        );
        if (primaryPhraseScore > 0) {
          const phraseReason = orderTaskPhrasesBySignal(highSignalPrimaryPhrases, taskTokenSignals)
            .slice(0, 3)
            .map((phrase) => phrase.replaceAll(' ', '_'))
            .join('|');
          upsertCandidate(
            candidates,
            unit,
            primaryPhraseScore * weights.task_token * 1.4,
            `task_phrase:${phraseReason}`,
            {
              markAnchor: true,
              taskTokens: primaryMatchedTokens,
              taskSignalDelta: primaryPhraseScore
            }
          );
        }

        const highSignalSupportingPhrases = supportingMatchedPhrases.filter((phrase) =>
          isHighSignalTaskPhrase(phrase, taskTokenSignals)
        );
        const supportingPhraseScore = highSignalSupportingPhrases.reduce(
          (sum, phrase) => sum + scoreTaskPhrase(phrase, taskTokenSignals),
          0
        );
        if (supportingPhraseScore > 0) {
          const phraseReason = orderTaskPhrasesBySignal(
            highSignalSupportingPhrases,
            taskTokenSignals
          )
            .slice(0, 3)
            .map((phrase) => phrase.replaceAll(' ', '_'))
            .join('|');
          upsertCandidate(
            candidates,
            unit,
            supportingPhraseScore * weights.task_token * 1.4 * SUPPORTING_TASK_PHRASE_MULTIPLIER,
            `task_support_phrase:${phraseReason}`,
            {
              markAnchor: true,
              taskSignalDelta: supportingPhraseScore * SUPPORTING_TASK_PHRASE_MULTIPLIER
            }
          );
        }
        continue;
      }

      const haystack = haystackCache.get(unit.id) ?? buildHaystack(unit);
      const haystackTokenSet = getHaystackTokenSet(unit.id, haystack);
      const matchedTokens = taskTokens.filter((token) => haystackTokenSet.has(token));
      const canonicalHaystack = getCanonicalHaystack(unit.id, haystack);
      const matchedPhrases = taskPhrases.filter((phrase) => canonicalHaystack.includes(phrase));
      if (matchedTokens.length === 0 && matchedPhrases.length === 0) continue;

      if (matchedTokens.length > 0) {
        const matchedTokenScore = scoreTaskTokens(matchedTokens, taskTokenSignals);
        upsertCandidate(
          candidates,
          unit,
          matchedTokenScore * weights.task_token,
          `task:${orderTaskTokensBySignal(matchedTokens, taskTokenSignals).slice(0, 5).join(',')}`,
          { markAnchor: true, taskTokens: matchedTokens, taskSignalDelta: matchedTokenScore }
        );
      }
      if (matchedPhrases.length > 0) {
        const highSignalPhrases = matchedPhrases.filter((phrase) =>
          isHighSignalTaskPhrase(phrase, taskTokenSignals)
        );
        const matchedPhraseScore = highSignalPhrases.reduce(
          (sum, phrase) => sum + scoreTaskPhrase(phrase, taskTokenSignals),
          0
        );
        if (matchedPhraseScore > 0) {
          const phraseReason = orderTaskPhrasesBySignal(highSignalPhrases, taskTokenSignals)
            .slice(0, 3)
            .map((phrase) => phrase.replaceAll(' ', '_'))
            .join('|');
          upsertCandidate(
            candidates,
            unit,
            matchedPhraseScore * weights.task_token * 1.4,
            `task_phrase:${phraseReason}`,
            { markAnchor: true, taskTokens: matchedTokens, taskSignalDelta: matchedPhraseScore }
          );
        }
      }
    }
  }

  if (effectiveLayer >= 4 && candidates.size > 0) {
    const snapshot = [...candidates.values()];
    for (const candidate of snapshot) {
      for (const relatedId of candidate.unit.related) {
        const relatedUnit = byId.get(relatedId);
        if (!relatedUnit) continue;
        upsertCandidate(candidates, relatedUnit, weights.related, `related:${candidate.unit.id}`);
      }
    }
  }

  if (requestedTypeTokens.size > 0 && candidates.size > 0) {
    const typeIntentBonus = Math.max(1, weights.task_token * TYPE_INTENT_BONUS_MULTIPLIER);
    const typeIntentMismatchPenalty = Math.max(
      1,
      weights.task_token * TYPE_INTENT_MISMATCH_PENALTY_MULTIPLIER
    );
    for (const candidate of candidates.values()) {
      const matchedTypeTokens = [...requestedTypeTokens].filter((token) =>
        getUnitTypeTokenSet(candidate.unit).has(token)
      );
      if (matchedTypeTokens.length > 0) {
        addContribution(
          candidate,
          typeIntentBonus * matchedTypeTokens.length,
          `task_type:${matchedTypeTokens.join(',')}`
        );
        continue;
      }

      const reasons = [...candidate.why];
      const hasTaskOrCoreSignal = reasons.some(
        (reason) =>
          reason.startsWith('core:') ||
          reason.startsWith('task:') ||
          reason.startsWith('task_phrase:') ||
          reason.startsWith('task_metadata:') ||
          reason.startsWith('task_support:') ||
          reason.startsWith('task_support_phrase:')
      );
      if (!hasTaskOrCoreSignal) continue;
      addContribution(candidate, -typeIntentMismatchPenalty, 'penalty:type_mismatch');
    }
  }

  if (usesHybridBoosts && candidates.size > 0) {
    if (taskTokens.length > 0) {
      for (const candidate of candidates.values()) {
        if (candidate.task_tokens.size === 0) continue;
        const rarityNormalized =
          scoreTaskTokens(candidate.task_tokens, taskTokenSignals) / candidate.task_tokens.size;
        const delta = rarityNormalized * weights.task_token * hybrid.lexical_rarity_boost;
        if (delta > 0) {
          addContribution(candidate, delta, 'hybrid:lexical_rarity');
        }
        if (candidate.task_tokens.size >= 2) {
          const coverage =
            scoreTaskTokens(candidate.task_tokens, taskTokenSignals) / totalTaskSignal;
          const coverageDelta = coverage * weights.task_token * 1.25;
          if (coverageDelta > 0) {
            addContribution(candidate, coverageDelta, 'hybrid:task_coverage');
          }
        }
      }
    }

    const graph = options.relatedGraph ?? buildRelatedGraph(eligibleUnits);
    const anchorIds = new Set(
      [...candidates.values()].filter((entry) => entry.anchor).map((entry) => entry.unit.id)
    );
    if (anchorIds.size > 0) {
      for (const candidate of candidates.values()) {
        const distance = minDistanceToAnchors(graph, candidate.unit.id, anchorIds);
        if (distance === undefined) continue;
        const proximity = 1 / (distance + 1);
        const delta = proximity * weights.related * hybrid.related_proximity_boost;
        if (delta <= 0) continue;
        addContribution(candidate, delta, `hybrid:related_proximity:d${distance}`);
      }
    }
  }

  if (strategy === 'adaptive-v2' && options.acceptanceModel && candidates.size > 0) {
    addAcceptanceModelContributions({
      candidates,
      model: options.acceptanceModel,
      weight: acceptanceWeight
    });
    if (adaptiveDiagnostics) {
      adaptiveV2Diagnostics = {
        ...adaptiveDiagnostics,
        feedback_model_applied: true,
        feedback_model_inputs_sha256: options.acceptanceModel.inputs_sha256,
        feedback_global_mean: options.acceptanceModel.global.mean
      };
    }
  }

  const hasStrongAnchors =
    taskTokens.length > 0 || goals.length > 0 || effectiveComponents.length > 0;
  if (hasStrongAnchors && candidates.size > 0) {
    const hasExplicitAnchors = goals.length > 0 || effectiveComponents.length > 0;
    const hasStrongTaskFocusedCandidate = [...candidates.values()].some((candidate) =>
      hasStrongTaskFocus(candidate)
    );
    const penalty = Math.max(1, weights.task_token * 0.75);
    const shallowTaskPenalty = Math.max(
      1,
      weights.task_token * SHALLOW_TASK_MATCH_PENALTY_MULTIPLIER
    );
    const zeroMatchCorePenalty = Math.max(
      1,
      weights.task_token * ZERO_MATCH_CORE_PENALTY_MULTIPLIER
    );
    for (const candidate of candidates.values()) {
      const reasons = [...candidate.why];
      const isCoreCandidate = reasons.some((reason) => reason.startsWith('core:'));
      const hasAnchorSignal = reasons.some(
        (reason) =>
          reason.startsWith('goal:') ||
          reason.startsWith('component:') ||
          reason.startsWith('adaptive:component_infer:') ||
          reason.startsWith('related:')
      );
      if (
        !hasExplicitAnchors &&
        taskTokens.length >= 4 &&
        candidate.task_tokens.size <= 1 &&
        isCoreCandidate
      ) {
        addContribution(
          candidate,
          -(candidate.task_tokens.size === 0 && !hasStrongTaskFocusedCandidate
            ? zeroMatchCorePenalty
            : shallowTaskPenalty),
          'penalty:shallow_task_match'
        );
      }
      if (hasAnchorSignal || candidate.task_signal >= 1) continue;
      if (!isCoreCandidate) continue;
      addContribution(candidate, -penalty, 'penalty:generic_core');
    }
  }

  if (taskTokens.length > 0 && candidates.size > 0) {
    const candidateList = [...candidates.values()];
    const strongTaskCandidateCount = candidateList.filter((candidate) =>
      hasStrongTaskFocus(candidate)
    ).length;
    const hasMultiTokenTaskCandidate = candidateList.some((candidate) =>
      hasMultiTokenTaskFocus(candidate)
    );
    if (
      strongTaskCandidateCount >= LOW_SIGNAL_PRUNE_MIN_STRONG_CANDIDATES &&
      hasMultiTokenTaskCandidate
    ) {
      for (const [candidateId, candidate] of [...candidates.entries()]) {
        if (hasStrongTaskFocus(candidate)) continue;
        const reasons = [...candidate.why];
        const isCoreOrBroadGoalCandidate = reasons.some(
          (reason) => reason.startsWith('core:') || reason.startsWith('goal:')
        );
        if (!isCoreOrBroadGoalCandidate) continue;
        const hasSpecificAnchor = reasons.some(
          (reason) =>
            reason.startsWith('component:') ||
            reason.startsWith('adaptive:component_infer:') ||
            reason.startsWith('related:')
        );
        if (hasSpecificAnchor) continue;
        if (getTaskContributionTotal(candidate) >= LOW_SIGNAL_TASK_CONTRIBUTION_THRESHOLD) {
          continue;
        }
        candidates.delete(candidateId);
      }
    }
  }

  if (diagnosticsEnabled) {
    for (const unit of eligibleUnits) {
      if (!candidates.has(unit.id)) {
        exclusions.push({ id: unit.id, reason: 'not_matched' });
      }
    }
  }

  const scoredUnits: ContextPackageUnit[] = [...candidates.values()].map((candidate) => {
    const costChars =
      options.costCharsById?.get(candidate.unit.id) ??
      formatContextUnitAsYaml(candidate.unit).length;
    const base: ContextPackageUnit = {
      unit: candidate.unit,
      summary: summarizeStatement(candidate.unit.statement, 140),
      why: [...candidate.why].sort(),
      score: candidate.score,
      cost_chars: costChars
    };
    if (!diagnosticsEnabled) return base;
    return {
      ...base,
      score_breakdown: normalizeBreakdown(candidate.breakdown)
    };
  });

  scoredUnits.sort((a, b) => b.score - a.score || a.unit.id.localeCompare(b.unit.id));

  const selected: ContextPackageUnit[] = [];
  let used = 0;
  for (let i = 0; i < scoredUnits.length; i++) {
    const entry = scoredUnits[i];
    if (!entry) continue;
    if (selected.length >= maxUnits) {
      if (diagnosticsEnabled) {
        for (let j = i; j < scoredUnits.length; j++) {
          const skipped = scoredUnits[j];
          if (!skipped) continue;
          exclusions.push({ id: skipped.unit.id, reason: 'max_units' });
        }
      }
      break;
    }
    if (used + entry.cost_chars > budgetChars) {
      if (diagnosticsEnabled) exclusions.push({ id: entry.unit.id, reason: 'budget' });
      continue;
    }
    selected.push(entry);
    used += entry.cost_chars;
  }

  const uniqueMissing = [...new Set(missingContextIds)].sort();
  const truncated = selected.length < scoredUnits.length;
  const requestedBudgetTokens =
    options.budgetTokens ?? estimateTokensFromChars(budgetChars, DEFAULT_CHARS_PER_TOKEN);
  const usedBudgetTokens = estimateTokensFromChars(used, DEFAULT_CHARS_PER_TOKEN);
  const budget: ContextPackageBudget = {
    chars: budgetChars,
    used,
    max_units: maxUnits,
    tokens: {
      requested: requestedBudgetTokens,
      used: usedBudgetTokens,
      chars_per_token: DEFAULT_CHARS_PER_TOKEN
    }
  };

  const result: ContextPackage = {
    strategy,
    goals: goals.map((goal) => ({ id: goal.id, statement: goal.statement })),
    components: effectiveComponents,
    budget,
    truncated,
    missing_context_ids: uniqueMissing,
    units: selected
  };
  if (task) result.task = task;
  if (diagnosticsEnabled) {
    result.diagnostics = {
      strategy,
      weights,
      ...(usesHybridBoosts ? { hybrid_v2: hybrid } : {}),
      ...(strategy === 'adaptive-v1' && adaptiveDiagnostics
        ? { adaptive_v1: adaptiveDiagnostics }
        : {}),
      ...(strategy === 'adaptive-v2' && adaptiveV2Diagnostics
        ? { adaptive_v2: adaptiveV2Diagnostics }
        : {}),
      exclusions: dedupeAndSortExclusions(exclusions)
    };
  }
  if (explainEnabled) {
    result.explanation = {
      strategy,
      layer: effectiveLayer,
      budget: {
        ...budget,
        truncated
      },
      missing_context_ids: uniqueMissing,
      selected_units: selected.map((entry) => ({
        id: entry.unit.id,
        score: entry.score,
        cost_chars: entry.cost_chars,
        why: entry.why,
        contributions: entry.score_breakdown ?? []
      })),
      exclusions: dedupeAndSortExclusions(exclusions),
      ...(strategy === 'adaptive-v1' && adaptiveDiagnostics
        ? { adaptive_v1: adaptiveDiagnostics }
        : {}),
      ...(strategy === 'adaptive-v2' && adaptiveV2Diagnostics
        ? { adaptive_v2: adaptiveV2Diagnostics }
        : {})
    };
  }
  return result;
}

export function buildContextPackagePlan(options: BuildContextPackageOptions): ContextPackagePlan {
  const pkg = buildContextPackage(options);
  return {
    ...(pkg.task ? { task: pkg.task } : {}),
    strategy: pkg.strategy,
    goals: pkg.goals.map((goal) => ({ id: goal.id, statement: goal.statement })),
    components: [...pkg.components],
    budget: { ...pkg.budget },
    truncated: pkg.truncated,
    missing_context_ids: [...pkg.missing_context_ids],
    units: pkg.units.map((entry) => ({
      id: entry.unit.id,
      summary: entry.summary,
      why: [...entry.why],
      score: entry.score,
      cost_chars: entry.cost_chars,
      ...(entry.score_breakdown
        ? { score_breakdown: entry.score_breakdown.map((item) => ({ ...item })) }
        : {})
    })),
    ...(pkg.diagnostics
      ? {
          diagnostics: {
            ...pkg.diagnostics,
            weights: { ...pkg.diagnostics.weights },
            ...(pkg.diagnostics.hybrid_v2 ? { hybrid_v2: { ...pkg.diagnostics.hybrid_v2 } } : {}),
            ...(pkg.diagnostics.adaptive_v1
              ? {
                  adaptive_v1: cloneAdaptiveDiagnostics(pkg.diagnostics.adaptive_v1)
                }
              : {}),
            ...(pkg.diagnostics.adaptive_v2
              ? {
                  adaptive_v2: cloneAdaptiveDiagnostics(pkg.diagnostics.adaptive_v2)
                }
              : {}),
            exclusions: pkg.diagnostics.exclusions.map((item) => ({ ...item }))
          }
        }
      : {}),
    ...(pkg.cache
      ? {
          cache: {
            ...pkg.cache
          }
        }
      : {}),
    ...(pkg.explanation
      ? {
          explanation: {
            ...pkg.explanation,
            budget: { ...pkg.explanation.budget },
            missing_context_ids: [...pkg.explanation.missing_context_ids],
            selected_units: pkg.explanation.selected_units.map((item) => ({
              ...item,
              why: [...item.why],
              contributions: item.contributions.map((contribution) => ({ ...contribution }))
            })),
            exclusions: pkg.explanation.exclusions.map((item) => ({ ...item })),
            ...(pkg.explanation.adaptive_v1
              ? {
                  adaptive_v1: cloneAdaptiveDiagnostics(pkg.explanation.adaptive_v1)
                }
              : {}),
            ...(pkg.explanation.adaptive_v2
              ? {
                  adaptive_v2: cloneAdaptiveDiagnostics(pkg.explanation.adaptive_v2)
                }
              : {})
          }
        }
      : {})
  };
}

export function materializeContextPackageFromPlan(options: {
  plan: ContextPackagePlan;
  unitsById: ReadonlyMap<string, ParsedContextUnit>;
}): ContextPackage {
  const selected = options.plan.units.map((entry) => {
    const unit = options.unitsById.get(entry.id);
    if (!unit) {
      throw new Error(`Context unit not found while materializing package plan: ${entry.id}`);
    }
    return {
      unit,
      summary: entry.summary,
      why: [...entry.why],
      score: entry.score,
      cost_chars: entry.cost_chars,
      ...(entry.score_breakdown
        ? { score_breakdown: entry.score_breakdown.map((item) => ({ ...item })) }
        : {})
    };
  });

  return {
    ...(options.plan.task ? { task: options.plan.task } : {}),
    strategy: options.plan.strategy,
    goals: options.plan.goals.map((goal) => ({ id: goal.id, statement: goal.statement })),
    components: [...options.plan.components],
    budget: { ...options.plan.budget },
    truncated: options.plan.truncated,
    missing_context_ids: [...options.plan.missing_context_ids],
    units: selected,
    ...(options.plan.diagnostics
      ? {
          diagnostics: {
            ...options.plan.diagnostics,
            weights: { ...options.plan.diagnostics.weights },
            ...(options.plan.diagnostics.hybrid_v2
              ? { hybrid_v2: { ...options.plan.diagnostics.hybrid_v2 } }
              : {}),
            ...(options.plan.diagnostics.adaptive_v1
              ? {
                  adaptive_v1: cloneAdaptiveDiagnostics(options.plan.diagnostics.adaptive_v1)
                }
              : {}),
            ...(options.plan.diagnostics.adaptive_v2
              ? {
                  adaptive_v2: cloneAdaptiveDiagnostics(options.plan.diagnostics.adaptive_v2)
                }
              : {}),
            exclusions: options.plan.diagnostics.exclusions.map((item) => ({ ...item }))
          }
        }
      : {}),
    ...(options.plan.cache
      ? {
          cache: {
            ...options.plan.cache
          }
        }
      : {}),
    ...(options.plan.explanation
      ? {
          explanation: {
            ...options.plan.explanation,
            budget: { ...options.plan.explanation.budget },
            missing_context_ids: [...options.plan.explanation.missing_context_ids],
            selected_units: options.plan.explanation.selected_units.map((item) => ({
              ...item,
              why: [...item.why],
              contributions: item.contributions.map((contribution) => ({ ...contribution }))
            })),
            exclusions: options.plan.explanation.exclusions.map((item) => ({ ...item })),
            ...(options.plan.explanation.adaptive_v1
              ? {
                  adaptive_v1: cloneAdaptiveDiagnostics(options.plan.explanation.adaptive_v1)
                }
              : {}),
            ...(options.plan.explanation.adaptive_v2
              ? {
                  adaptive_v2: cloneAdaptiveDiagnostics(options.plan.explanation.adaptive_v2)
                }
              : {})
          }
        }
      : {})
  };
}
