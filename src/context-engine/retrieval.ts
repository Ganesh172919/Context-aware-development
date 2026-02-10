/**
 * Context package retrieval (budgeted selection).
 *
 * `buildContextPackage()` is the core retrieval primitive. It selects relevant
 * context units for a task while enforcing a character budget and max unit cap.
 *
 * Strategies:
 * - `legacy`: current layered scoring behavior (default, non-breaking)
 * - `hybrid-v2`: legacy plus lexical-rarity and related-proximity boosts
 */
import { formatContextUnitAsYaml } from './serialize.js';
import type { ParsedContextUnit } from './io.js';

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

export const DEFAULT_RETRIEVAL_WEIGHTS: RetrievalWeights = {
  core_type: 100,
  core_applies: 60,
  goal: 90,
  component: 70,
  task_token: 10,
  related: 30
};

export type RetrievalStrategy = 'legacy' | 'hybrid-v2';

export type HybridV2Settings = {
  lexical_rarity_boost: number;
  related_proximity_boost: number;
};

export const DEFAULT_HYBRID_V2_SETTINGS: HybridV2Settings = {
  lexical_rarity_boost: 1.5,
  related_proximity_boost: 1.1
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
  exclusions: ContextPackageExclusion[];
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

export type BuildContextPackageOptions = {
  units: ParsedContextUnit[];
  task?: string;
  goals?: ContextPackageGoal[];
  components?: string[];
  layer?: number;
  budgetChars?: number;
  maxUnits?: number;
  includeDeprecated?: boolean;
  weights?: Partial<RetrievalWeights>;
  strategy?: RetrievalStrategy;
  hybridV2?: Partial<HybridV2Settings>;
  diagnostics?: boolean;
  haystackCache?: RetrievalHaystackCache;
};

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

function extractTokens(text: string): string[] {
  const tokens = text
    .toLowerCase()
    .split(/[^a-z0-9_-]+/g)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3);
  return [...new Set(tokens)];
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
  const value = (strategy ?? 'legacy').trim().toLowerCase();
  if (value === 'legacy' || value === 'hybrid-v2') return value;
  throw new Error(`Invalid strategy ${strategy}; expected legacy|hybrid-v2`);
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
  const layer = options.layer ?? 3;
  if (![1, 2, 3, 4].includes(layer)) {
    throw new Error(`Invalid layer ${layer}; expected 1..4`);
  }

  const budgetChars = options.budgetChars ?? 4000;
  if (!Number.isFinite(budgetChars) || budgetChars <= 0) {
    throw new Error(`Invalid budgetChars ${budgetChars}; expected a positive number`);
  }

  const maxUnits = options.maxUnits ?? 20;
  if (!Number.isFinite(maxUnits) || maxUnits <= 0) {
    throw new Error(`Invalid maxUnits ${maxUnits}; expected a positive number`);
  }

  const includeDeprecated = options.includeDeprecated ?? false;
  const diagnosticsEnabled = options.diagnostics ?? false;
  const strategy = resolveStrategy(options.strategy);
  const weights = resolveWeights(options.weights);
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

  if (layer >= 1) {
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

  if (layer >= 2 && goals.length > 0) {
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

  if (layer >= 2 && components.length > 0) {
    const componentSet = new Set(components);
    for (const unit of eligibleUnits) {
      for (const compId of unit.scope.components) {
        if (!componentSet.has(compId)) continue;
        upsertCandidate(candidates, unit, weights.component, `component:${compId}`, {
          markAnchor: true
        });
      }
    }
  }

  const taskTokens = layer >= 3 && task ? extractTokens(task) : [];
  if (taskTokens.length > 0) {
    for (const unit of eligibleUnits) {
      const haystack = haystackCache.get(unit.id) ?? buildHaystack(unit);
      const matched = taskTokens.filter((token) => haystack.includes(token));
      if (matched.length === 0) continue;
      upsertCandidate(
        candidates,
        unit,
        matched.length * weights.task_token,
        `task:${matched.slice(0, 5).join(',')}`,
        { markAnchor: true, taskTokens: matched }
      );
    }
  }

  if (layer >= 4 && candidates.size > 0) {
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
      const df = computeTokenDocumentFrequency(eligibleUnits, haystackCache);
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

    const graph = buildRelatedGraph(eligibleUnits);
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

  if (diagnosticsEnabled) {
    for (const unit of eligibleUnits) {
      if (!candidates.has(unit.id)) {
        exclusions.push({ id: unit.id, reason: 'not_matched' });
      }
    }
  }

  const scoredUnits: ContextPackageUnit[] = [...candidates.values()].map((candidate) => {
    const costChars = formatContextUnitAsYaml(candidate.unit).length;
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
    components,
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
      exclusions: dedupeAndSortExclusions(exclusions)
    };
  }
  return result;
}
