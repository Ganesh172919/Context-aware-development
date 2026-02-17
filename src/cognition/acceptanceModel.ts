import { createHash } from 'node:crypto';

export type AcceptanceFeedbackEvent = {
  id: string;
  accepted_ids: string[];
  rejected_ids: string[];
};

export type AcceptanceModelUnit = {
  id: string;
  type: string;
  components: string[];
  tags: string[];
};

export type AcceptanceModelPosterior = {
  alpha: number;
  beta: number;
  mean: number;
  support: number;
};

export type AcceptanceModel = {
  version: 'acceptance-model.v1';
  generated_at: string;
  inputs_sha256: string;
  priors: {
    alpha: number;
    beta: number;
  };
  totals: {
    events: number;
    accepted: number;
    rejected: number;
  };
  global: AcceptanceModelPosterior;
  by_unit: Record<string, AcceptanceModelPosterior>;
  by_type: Record<string, AcceptanceModelPosterior>;
  by_component: Record<string, AcceptanceModelPosterior>;
  by_tag: Record<string, AcceptanceModelPosterior>;
};

export type FitAcceptanceModelOptions = {
  priors?: {
    alpha?: number;
    beta?: number;
  };
  generatedAt?: string;
  featureLimits?: {
    maxComponentsPerUnit?: number;
    maxTagsPerUnit?: number;
  };
};

export type ScoreAcceptanceFeatures = {
  unitId: string;
  unitType?: string;
  components?: string[];
  tags?: string[];
};

export type AcceptanceScore = {
  score: number;
  breakdown: {
    global: number;
    unit?: number;
    type?: number;
    components: Array<{ component: string; score: number }>;
    tags: Array<{ tag: string; score: number }>;
  };
};

type Counts = {
  accepted: number;
  rejected: number;
};

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort((a, b) =>
      a[0].localeCompare(b[0])
    );
    return `{${entries
      .map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

function hashSha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function computePosterior(counts: Counts, alpha: number, beta: number): AcceptanceModelPosterior {
  const support = counts.accepted + counts.rejected;
  const a = alpha + counts.accepted;
  const b = beta + counts.rejected;
  return {
    alpha: Number(a.toFixed(8)),
    beta: Number(b.toFixed(8)),
    mean: Number((a / (a + b)).toFixed(8)),
    support
  };
}

function increment(
  counter: Map<string, Counts>,
  key: string,
  accepted: number,
  rejected: number
): void {
  const current = counter.get(key) ?? { accepted: 0, rejected: 0 };
  current.accepted += accepted;
  current.rejected += rejected;
  counter.set(key, current);
}

function toPosteriorRecord(
  counter: Map<string, Counts>,
  alpha: number,
  beta: number
): Record<string, AcceptanceModelPosterior> {
  return Object.fromEntries(
    [...counter.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([key, counts]) => [key, computePosterior(counts, alpha, beta)])
  );
}

export function fitAcceptanceModel(
  events: AcceptanceFeedbackEvent[],
  units: AcceptanceModelUnit[],
  options?: FitAcceptanceModelOptions
): AcceptanceModel {
  const alpha = options?.priors?.alpha ?? 1;
  const beta = options?.priors?.beta ?? 1;
  if (!Number.isFinite(alpha) || alpha <= 0 || !Number.isFinite(beta) || beta <= 0) {
    throw new Error(
      `Invalid priors alpha=${String(alpha)} beta=${String(beta)}; expected positive numbers`
    );
  }
  const maxComponents = options?.featureLimits?.maxComponentsPerUnit ?? 16;
  const maxTags = options?.featureLimits?.maxTagsPerUnit ?? 32;

  const unitsById = new Map(units.map((unit) => [unit.id, unit]));
  const byUnit = new Map<string, Counts>();
  const byType = new Map<string, Counts>();
  const byComponent = new Map<string, Counts>();
  const byTag = new Map<string, Counts>();
  let acceptedTotal = 0;
  let rejectedTotal = 0;

  for (const event of events) {
    for (const contextId of event.accepted_ids) {
      acceptedTotal += 1;
      increment(byUnit, contextId, 1, 0);
      const unit = unitsById.get(contextId);
      if (!unit) continue;
      increment(byType, unit.type, 1, 0);
      for (const component of unit.components.slice(0, maxComponents)) {
        increment(byComponent, component, 1, 0);
      }
      for (const tag of unit.tags.slice(0, maxTags)) {
        increment(byTag, tag, 1, 0);
      }
    }
    for (const contextId of event.rejected_ids) {
      rejectedTotal += 1;
      increment(byUnit, contextId, 0, 1);
      const unit = unitsById.get(contextId);
      if (!unit) continue;
      increment(byType, unit.type, 0, 1);
      for (const component of unit.components.slice(0, maxComponents)) {
        increment(byComponent, component, 0, 1);
      }
      for (const tag of unit.tags.slice(0, maxTags)) {
        increment(byTag, tag, 0, 1);
      }
    }
  }

  for (const unit of units) {
    if (!byUnit.has(unit.id)) {
      byUnit.set(unit.id, { accepted: 0, rejected: 0 });
    }
    if (!byType.has(unit.type)) {
      byType.set(unit.type, { accepted: 0, rejected: 0 });
    }
    for (const component of unit.components.slice(0, maxComponents)) {
      if (!byComponent.has(component)) {
        byComponent.set(component, { accepted: 0, rejected: 0 });
      }
    }
    for (const tag of unit.tags.slice(0, maxTags)) {
      if (!byTag.has(tag)) {
        byTag.set(tag, { accepted: 0, rejected: 0 });
      }
    }
  }

  const globalPosterior = computePosterior(
    { accepted: acceptedTotal, rejected: rejectedTotal },
    alpha,
    beta
  );
  const inputFingerprint = hashSha256(
    stableStringify({
      priors: { alpha, beta },
      events: events
        .map((event) => ({
          id: event.id,
          accepted_ids: event.accepted_ids.slice().sort((a, b) => a.localeCompare(b)),
          rejected_ids: event.rejected_ids.slice().sort((a, b) => a.localeCompare(b))
        }))
        .sort((a, b) => a.id.localeCompare(b.id)),
      units: units
        .map((unit) => ({
          id: unit.id,
          type: unit.type,
          components: unit.components.slice().sort((a, b) => a.localeCompare(b)),
          tags: unit.tags.slice().sort((a, b) => a.localeCompare(b))
        }))
        .sort((a, b) => a.id.localeCompare(b.id))
    })
  );

  return {
    version: 'acceptance-model.v1',
    generated_at: options?.generatedAt ?? new Date().toISOString(),
    inputs_sha256: inputFingerprint,
    priors: { alpha, beta },
    totals: {
      events: events.length,
      accepted: acceptedTotal,
      rejected: rejectedTotal
    },
    global: globalPosterior,
    by_unit: toPosteriorRecord(byUnit, alpha, beta),
    by_type: toPosteriorRecord(byType, alpha, beta),
    by_component: toPosteriorRecord(byComponent, alpha, beta),
    by_tag: toPosteriorRecord(byTag, alpha, beta)
  };
}

function scoreFromPosterior(
  model: AcceptanceModel,
  category: Record<string, AcceptanceModelPosterior>,
  key: string | undefined
): number | undefined {
  if (!key) return undefined;
  return category[key]?.mean;
}

export function scoreAcceptancePrior(
  model: AcceptanceModel,
  features: ScoreAcceptanceFeatures
): AcceptanceScore {
  const componentScores = (features.components ?? [])
    .map((component) => ({
      component,
      score: scoreFromPosterior(model, model.by_component, component)
    }))
    .filter((entry): entry is { component: string; score: number } => entry.score !== undefined);
  const tagScores = (features.tags ?? [])
    .map((tag) => ({ tag, score: scoreFromPosterior(model, model.by_tag, tag) }))
    .filter((entry): entry is { tag: string; score: number } => entry.score !== undefined);

  const unit = scoreFromPosterior(model, model.by_unit, features.unitId);
  const type = scoreFromPosterior(model, model.by_type, features.unitType);
  const componentAvg =
    componentScores.length > 0
      ? componentScores.reduce((sum, item) => sum + item.score, 0) / componentScores.length
      : undefined;
  const tagAvg =
    tagScores.length > 0
      ? tagScores.reduce((sum, item) => sum + item.score, 0) / tagScores.length
      : undefined;
  const global = model.global.mean;

  const parts: Array<{ score: number; weight: number }> = [{ score: global, weight: 0.05 }];
  if (unit !== undefined) parts.push({ score: unit, weight: 0.5 });
  if (type !== undefined) parts.push({ score: type, weight: 0.2 });
  if (componentAvg !== undefined) parts.push({ score: componentAvg, weight: 0.15 });
  if (tagAvg !== undefined) parts.push({ score: tagAvg, weight: 0.1 });

  const totalWeight = parts.reduce((sum, item) => sum + item.weight, 0);
  const score =
    totalWeight > 0
      ? parts.reduce((sum, item) => sum + item.score * item.weight, 0) / totalWeight
      : global;

  return {
    score: Number(score.toFixed(8)),
    breakdown: {
      global: Number(global.toFixed(8)),
      ...(unit !== undefined ? { unit: Number(unit.toFixed(8)) } : {}),
      ...(type !== undefined ? { type: Number(type.toFixed(8)) } : {}),
      components: componentScores.map((entry) => ({
        component: entry.component,
        score: Number(entry.score.toFixed(8))
      })),
      tags: tagScores.map((entry) => ({ tag: entry.tag, score: Number(entry.score.toFixed(8)) }))
    }
  };
}
