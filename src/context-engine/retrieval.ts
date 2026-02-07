/**
 * Context package retrieval (budgeted selection).
 *
 * `buildContextPackage()` is the core “agent-facing” retrieval primitive in this repo:
 * it selects a small set of the most relevant context units for a task while
 * enforcing a size budget.
 *
 * Retrieval strategy (layered; higher layers add more candidates):
 * - Layer 1: always-valuable “core” context (purpose/principle/definition/invariant)
 *           + broad `applies_to` values like `all_work`
 * - Layer 2: goal-anchored context (`goal.related_context`) + component-anchored context
 * - Layer 3: task token matching across a unit’s “haystack” fields
 * - Layer 4: expansion along `related:` links from already-selected candidates
 *
 * Budgeting:
 * - Uses character counts of the YAML serialization (`formatContextUnitAsYaml()`).
 * - Also caps the number of units (`maxUnits`).
 *
 * Output:
 * - A structured package with selection reasons (`why`) and scores for transparency.
 *
 * References:
 * - CLI surface: `cad ctx package` (see `src/cli/contextCommands.ts`)
 * - Edge cases: `docs/EDGE_CASES.md`
 */
import { formatContextUnitAsYaml } from './serialize.js';
import type { ParsedContextUnit } from './io.js';

export type ContextPackageGoal = {
  id: string;
  statement: string;
  related_context: string[];
};

export type ContextPackageUnit = {
  unit: ParsedContextUnit;
  summary: string;
  why: string[];
  score: number;
  cost_chars: number;
};

export type ContextPackage = {
  task?: string;
  goals: Array<{ id: string; statement: string }>;
  components: string[];
  budget: { chars: number; used: number; max_units: number };
  truncated: boolean;
  missing_context_ids: string[];
  units: ContextPackageUnit[];
};

type Candidate = { unit: ParsedContextUnit; score: number; why: Set<string> };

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

function extractTokens(text: string): string[] {
  const tokens = text
    .toLowerCase()
    .split(/[^a-z0-9_-]+/g)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3);
  return [...new Set(tokens)];
}

function addCandidate(
  candidates: Map<string, Candidate>,
  unit: ParsedContextUnit,
  scoreDelta: number,
  reason: string
): void {
  const existing = candidates.get(unit.id);
  if (!existing) {
    candidates.set(unit.id, { unit, score: scoreDelta, why: new Set([reason]) });
    return;
  }
  existing.score += scoreDelta;
  existing.why.add(reason);
}

export function buildContextPackage(options: {
  units: ParsedContextUnit[];
  task?: string;
  goals?: ContextPackageGoal[];
  components?: string[];
  layer?: number;
  budgetChars?: number;
  maxUnits?: number;
  includeDeprecated?: boolean;
}): ContextPackage {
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

  const task = options.task?.trim() || undefined;
  const goals = options.goals ?? [];
  const components = (options.components ?? []).map((c) => c.trim()).filter(Boolean);

  const eligibleUnits = includeDeprecated
    ? options.units
    : options.units.filter((u) => u.validity.state !== 'deprecated');
  const byId = new Map(eligibleUnits.map((u) => [u.id, u]));

  const missingContextIds: string[] = [];
  const candidates = new Map<string, Candidate>();

  if (layer >= 1) {
    const coreTypes = new Set<string>(['purpose', 'principle', 'definition', 'invariant']);
    const broadAppliesTo = new Set<string>(['all_work', 'all_agent_actions', 'all_documents']);

    for (const unit of eligibleUnits) {
      if (coreTypes.has(unit.type)) {
        addCandidate(candidates, unit, 100, `core:${unit.type}`);
      }
      if (unit.scope.applies_to.some((s) => broadAppliesTo.has(s))) {
        addCandidate(candidates, unit, 60, 'core:applies_to');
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
        addCandidate(candidates, unit, 90, `goal:${goal.id}`);
      }
    }
  }

  if (layer >= 2 && components.length > 0) {
    const componentSet = new Set(components);
    for (const unit of eligibleUnits) {
      for (const compId of unit.scope.components) {
        if (componentSet.has(compId)) {
          addCandidate(candidates, unit, 70, `component:${compId}`);
        }
      }
    }
  }

  if (layer >= 3 && task) {
    const tokens = extractTokens(task);
    if (tokens.length > 0) {
      for (const unit of eligibleUnits) {
        const haystack = buildHaystack(unit);
        const matched = tokens.filter((t) => haystack.includes(t));
        if (matched.length === 0) continue;
        addCandidate(
          candidates,
          unit,
          matched.length * 10,
          `task:${matched.slice(0, 5).join(',')}`
        );
      }
    }
  }

  if (layer >= 4 && candidates.size > 0) {
    const snapshot = [...candidates.values()];
    for (const cand of snapshot) {
      for (const relatedId of cand.unit.related) {
        const unit = byId.get(relatedId);
        if (!unit) continue;
        addCandidate(candidates, unit, 30, `related:${cand.unit.id}`);
      }
    }
  }

  const scoredUnits: ContextPackageUnit[] = [...candidates.values()].map((cand) => {
    const costChars = formatContextUnitAsYaml(cand.unit).length;
    return {
      unit: cand.unit,
      summary: summarizeStatement(cand.unit.statement, 140),
      why: [...cand.why].sort(),
      score: cand.score,
      cost_chars: costChars
    };
  });

  scoredUnits.sort((a, b) => b.score - a.score || a.unit.id.localeCompare(b.unit.id));

  const selected: ContextPackageUnit[] = [];
  let used = 0;
  for (const entry of scoredUnits) {
    if (selected.length >= maxUnits) break;
    if (used + entry.cost_chars > budgetChars) continue;
    selected.push(entry);
    used += entry.cost_chars;
  }

  const uniqueMissing = [...new Set(missingContextIds)].sort();
  const truncated = selected.length < scoredUnits.length;

  const base: Omit<ContextPackage, 'task'> = {
    goals: goals.map((g) => ({ id: g.id, statement: g.statement })),
    components,
    budget: { chars: budgetChars, used, max_units: maxUnits },
    truncated,
    missing_context_ids: uniqueMissing,
    units: selected
  };

  return task ? { ...base, task } : base;
}
