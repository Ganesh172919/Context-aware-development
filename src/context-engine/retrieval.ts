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
 */
import { formatContextUnitAsYaml } from './serialize.js';
import type { ParsedContextUnit } from './io.js';
import type { ComponentEntry } from '../component-registry/componentSchema.js';

export type ContextPackageGoal = {
  id: string;
  statement: string;
  related_context: string[];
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

export type RetrievalStrategy = 'legacy' | 'hybrid-v2' | 'adaptive-v1';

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
  exclusions: ContextPackageExclusion[];
};

export type ContextPackageExplanationUnit = {
  id: string;
  score: number;
  cost_chars: number;
  why: string[];
  contributions: ContextPackageScoreContribution[];
};

export type ContextPackageExplanation = {
  strategy: RetrievalStrategy;
  layer: number;
  budget: { chars: number; used: number; max_units: number; truncated: boolean };
  missing_context_ids: string[];
  selected_units: ContextPackageExplanationUnit[];
  exclusions: ContextPackageExclusion[];
  adaptive_v1?: AdaptiveV1Diagnostics;
};

export type ContextPackage = {
  task?: string;
  strategy: RetrievalStrategy;
  goals: Array<{ id: string; statement: string }>;
  components: string[];
  budget: { chars: number; used: number; max_units: number };
  truncated: boolean;
  missing_context_ids: string[];
  units: ContextPackageUnit[];
  diagnostics?: ContextPackageDiagnostics;
  explanation?: ContextPackageExplanation;
};

type Candidate = {
  unit: ParsedContextUnit;
  score: number;
  why: Set<string>;
  breakdown: Map<string, number>;
  task_tokens: Set<string>;
  anchor: boolean;
};

export type RetrievalHaystackCache = Map<string, string>;

export type RetrievalCorpusCaches = {
  haystackCache: RetrievalHaystackCache;
  token_df: Map<string, number>;
  related_graph: Map<string, string[]>;
  cost_chars_by_id: Map<string, number>;
};

export type BuildContextPackageOptions = {
  units: ParsedContextUnit[];
  task?: string;
  goals?: ContextPackageGoal[];
  components?: string[];
  componentCatalog?: ComponentEntry[];
  layer?: number;
  budgetChars?: number;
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
};

const KNOWN_ID_TOKEN_PREFIXES = new Set([
  'ctx',
  'goal',
  'dec',
  'inv',
  'comp',
  'iter',
  'sug',
  'fdb',
  'tsk',
  'pev'
]);

function collapseWhitespace(text: string): string {
  return text.replaceAll(/\s+/g, ' ').trim();
}

function summarizeStatement(statement: string, maxLen: number): string {
  const line = collapseWhitespace(statement);
  if (line.length <= maxLen) return line;
  return `${line.slice(0, Math.max(0, maxLen - 3)).trimEnd()}...`;
}

function buildHaystack(unit: ParsedContextUnit): string {
  const parts: string[] = [
    unit.id,
    unit.type,
    unit.scope.level,
    ...unit.scope.components,
    ...unit.scope.applies_to,
    unit.statement,
    unit.rationale,
    ...unit.source.references,
    unit.evidence.details,
    unit.validity.state,
    unit.validity.reviewed,
    unit.last_reviewed,
    unit.confidence,
    ...unit.tags,
    ...unit.related
  ];
  return parts.join('\n').toLowerCase();
}

export function precomputeRetrievalHaystacks(units: ParsedContextUnit[]): RetrievalHaystackCache {
  const cache: RetrievalHaystackCache = new Map();
  for (const unit of units) {
    cache.set(unit.id, buildHaystack(unit));
  }
  return cache;
}

function splitTokens(text: string): string[] {
  const parseTokenVariants = (rawToken: string): string[] => {
    const token = rawToken.trim().toLowerCase();
    if (token.length < 3) return [];

    const variants = [token];
    const hasCompositeDelimiter = token.includes('-') || token.includes('_');
    if (!hasCompositeDelimiter || isKnownIdToken(token)) return variants;

    for (const part of token.split(/[-_]+/g)) {
      const normalizedPart = part.trim();
      if (normalizedPart.length < 3) continue;
      if (/^\d+$/.test(normalizedPart)) continue;
      variants.push(normalizedPart);
    }
    return variants;
  };

  return text
    .toLowerCase()
    .split(/[^a-z0-9_-]+/g)
    .flatMap((token) => parseTokenVariants(token));
}

function isKnownIdToken(token: string): boolean {
  const match = /^([a-z]+)-[a-z0-9]+(?:-\d+)?$/.exec(token);
  if (!match) return false;
  const prefix = match[1];
  if (!prefix) return false;
  return KNOWN_ID_TOKEN_PREFIXES.has(prefix);
}

function canonicalizeToken(token: string): string {
  let t = token.trim().toLowerCase();
  if (t.length < 3) return '';

  if (t.endsWith('ies') && t.length > 5) t = `${t.slice(0, -3)}y`;
  else if (t.endsWith('ing') && t.length > 6) t = t.slice(0, -3);
  else if (t.endsWith('ed') && t.length > 5) t = t.slice(0, -2);
  else if (t.endsWith('es') && t.length > 5) t = t.slice(0, -2);
  else if (t.endsWith('s') && t.length > 4) t = t.slice(0, -1);

  if (t === 'behaviour') return 'behavior';
  if (t === 'optimise') return 'optimize';
  if (t === 'optimised') return 'optimize';
  if (t === 'optimisation') return 'optimization';
  if (t === 'vscode') return 'extension';
  if (t === 'sdk') return 'provider';
  return t;
}

function extractOrderedCanonicalTokens(text: string): string[] {
  return splitTokens(text)
    .map((token) => canonicalizeToken(token))
    .filter((token) => token.length >= 3);
}

function extractTokens(text: string): string[] {
  return [...new Set(extractOrderedCanonicalTokens(text))];
}

function canonicalizeTextForMatching(text: string): string {
  return extractOrderedCanonicalTokens(text).join(' ');
}

export function tokenizeRetrievalText(text: string): string[] {
  return extractTokens(text);
}

export function canonicalizeRetrievalText(text: string): string {
  return canonicalizeTextForMatching(text);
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
  options?: { markAnchor?: boolean; taskTokens?: string[] }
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
      anchor: options?.markAnchor ?? false
    });
    return;
  }
  addContribution(existing, scoreDelta, reason);
  if (options?.markAnchor) existing.anchor = true;
  for (const token of options?.taskTokens ?? []) existing.task_tokens.add(token);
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
  if (value === 'legacy' || value === 'hybrid-v2' || value === 'adaptive-v1') return value;
  throw new Error(`Invalid strategy ${strategy}; expected legacy|hybrid-v2|adaptive-v1`);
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
  componentCatalog: ComponentEntry[],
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
  for (const unit of eligibleUnits) {
    costCharsById.set(unit.id, formatContextUnitAsYaml(unit).length);
  }
  return {
    haystackCache: haystackCache,
    token_df: tokenDf,
    related_graph: relatedGraph,
    cost_chars_by_id: costCharsById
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

  const budgetChars = options.budgetChars ?? DEFAULT_RETRIEVAL_DEFAULTS.budgetChars;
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
  let weights = resolveWeights(options.weights);
  const hybrid = resolveHybridSettings(options.hybridV2);

  const task = options.task?.trim() || undefined;
  const goals = options.goals ?? [];
  const components = (options.components ?? []).map((c) => c.trim()).filter(Boolean);

  const eligibleUnits = includeDeprecated
    ? options.units
    : options.units.filter((u) => u.validity.state !== 'deprecated');
  const byId = new Map(eligibleUnits.map((u) => [u.id, u]));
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
  let effectiveLayer = layer;
  let effectiveComponents = components.slice();
  let adaptiveDiagnostics: AdaptiveV1Diagnostics | undefined;
  const orderedTaskTokens = task ? extractOrderedCanonicalTokens(task) : [];
  const taskTokens = [...new Set(orderedTaskTokens)];
  const taskPhrases = buildTaskPhrases(orderedTaskTokens);

  if (strategy === 'adaptive-v1' && taskTokens.length > 0) {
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
  }

  if (effectiveLayer >= 1) {
    const coreTypes = new Set<string>(['purpose', 'principle', 'definition', 'invariant']);
    const broadAppliesTo = new Set<string>(['all_work', 'all_agent_actions', 'all_documents']);

    for (const unit of eligibleUnits) {
      if (coreTypes.has(unit.type)) {
        upsertCandidate(candidates, unit, weights.core_type, `core:${unit.type}`);
      }
      if (unit.scope.applies_to.some((s) => broadAppliesTo.has(s))) {
        upsertCandidate(candidates, unit, weights.core_applies, 'core:applies_to');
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
    for (const unit of eligibleUnits) {
      for (const compId of unit.scope.components) {
        if (!componentSet.has(compId)) continue;
        const reason =
          strategy === 'adaptive-v1' && !components.includes(compId)
            ? `adaptive:component_infer:${compId}`
            : `component:${compId}`;
        upsertCandidate(candidates, unit, weights.component, reason, { markAnchor: true });
      }
    }
  }
  if (effectiveLayer >= 3 && taskTokens.length > 0) {
    for (const unit of eligibleUnits) {
      const haystack = haystackCache.get(unit.id) ?? buildHaystack(unit);
      const haystackTokenSet = getHaystackTokenSet(unit.id, haystack);
      const matchedTokens = taskTokens.filter((token) => haystackTokenSet.has(token));
      const canonicalHaystack = getCanonicalHaystack(unit.id, haystack);
      const matchedPhrases = taskPhrases.filter((phrase) => canonicalHaystack.includes(phrase));
      if (matchedTokens.length === 0 && matchedPhrases.length === 0) continue;

      if (matchedTokens.length > 0) {
        upsertCandidate(
          candidates,
          unit,
          matchedTokens.length * weights.task_token,
          `task:${matchedTokens.slice(0, 5).join(',')}`,
          { markAnchor: true, taskTokens: matchedTokens }
        );
      }
      if (matchedPhrases.length > 0) {
        const phraseReason = matchedPhrases
          .slice(0, 3)
          .map((phrase) => phrase.replaceAll(' ', '_'))
          .join('|');
        upsertCandidate(
          candidates,
          unit,
          matchedPhrases.length * weights.task_token * 1.4,
          `task_phrase:${phraseReason}`,
          { markAnchor: true, taskTokens: matchedTokens }
        );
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

  if (strategy === 'hybrid-v2' && candidates.size > 0) {
    if (taskTokens.length > 0) {
      const df = options.tokenDocumentFrequency ?? computeTokenDocumentFrequency(eligibleUnits, haystackCache);
      const docCount = Math.max(1, eligibleUnits.length);
      let maxIdf = 0;
      const idfCache = new Map<string, number>();
      for (const token of taskTokens) {
        const dfValue = df.get(token) ?? 0;
        const idf = Math.log((docCount + 1) / (dfValue + 1)) + 1;
        idfCache.set(token, idf);
        if (idf > maxIdf) maxIdf = idf;
      }
      const denominator = maxIdf > 0 ? maxIdf : 1;

      for (const candidate of candidates.values()) {
        if (candidate.task_tokens.size === 0) continue;
        const idfValues = [...candidate.task_tokens].map((token) => idfCache.get(token) ?? 0);
        const avgIdf = idfValues.reduce((sum, value) => sum + value, 0) / idfValues.length;
        const rarityNormalized = avgIdf / denominator;
        const delta = rarityNormalized * weights.task_token * hybrid.lexical_rarity_boost;
        if (delta > 0) {
          addContribution(candidate, delta, 'hybrid:lexical_rarity');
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

  const hasStrongAnchors =
    taskTokens.length > 0 || goals.length > 0 || effectiveComponents.length > 0;
  if (hasStrongAnchors && candidates.size > 0) {
    const penalty = Math.max(1, weights.task_token * 0.75);
    for (const candidate of candidates.values()) {
      const reasons = [...candidate.why];
      const hasAnchorSignal = reasons.some(
        (reason) =>
          reason.startsWith('goal:') ||
          reason.startsWith('component:') ||
          reason.startsWith('adaptive:component_infer:') ||
          reason.startsWith('task:') ||
          reason.startsWith('task_phrase:') ||
          reason.startsWith('related:') ||
          reason.startsWith('hybrid:lexical_rarity')
      );
      if (hasAnchorSignal) continue;
      if (!reasons.some((reason) => reason.startsWith('core:'))) continue;
      addContribution(candidate, -penalty, 'penalty:generic_core');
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
      options.costCharsById?.get(candidate.unit.id) ?? formatContextUnitAsYaml(candidate.unit).length;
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

  const result: ContextPackage = {
    strategy,
    goals: goals.map((goal) => ({ id: goal.id, statement: goal.statement })),
    components: effectiveComponents,
    budget: { chars: budgetChars, used, max_units: maxUnits },
    truncated,
    missing_context_ids: uniqueMissing,
    units: selected
  };
  if (task) result.task = task;
  if (diagnosticsEnabled) {
    result.diagnostics = {
      strategy,
      weights,
      ...(strategy === 'hybrid-v2' ? { hybrid_v2: hybrid } : {}),
      ...(strategy === 'adaptive-v1' && adaptiveDiagnostics
        ? { adaptive_v1: adaptiveDiagnostics }
        : {}),
      exclusions: dedupeAndSortExclusions(exclusions)
    };
  }
  if (explainEnabled) {
    result.explanation = {
      strategy,
      layer: effectiveLayer,
      budget: {
        chars: budgetChars,
        used,
        max_units: maxUnits,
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
        : {})
    };
  }
  return result;
}
