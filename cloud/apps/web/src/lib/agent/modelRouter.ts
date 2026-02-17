import type { PlanName } from '@/lib/api/entitlements';

export type ModelPreference = 'balanced' | 'quality' | 'cost';
export type ModelProvider = 'openai' | 'anthropic' | 'local';
export type ModelReasoningEffort = 'low' | 'medium' | 'high';

export type ModelRoutingInput = {
  plan: PlanName;
  preference?: ModelPreference;
  requiresCodeGeneration?: boolean;
  requiresLongContext?: boolean;
  maxLatencyMs?: number;
};

export type RoutedModel = {
  provider: ModelProvider;
  model: string;
  reasoningEffort: ModelReasoningEffort;
  estimatedInputCostMicros: number;
  estimatedOutputCostMicros: number;
  rationale: string;
};

type ModelCatalogEntry = Omit<RoutedModel, 'rationale'> & {
  qualityScore: number;
  speedScore: number;
  longContextScore: number;
  codegenScore: number;
};

const MODEL_CATALOG: ModelCatalogEntry[] = [
  {
    provider: 'openai',
    model: 'gpt-4.1-mini',
    reasoningEffort: 'medium',
    estimatedInputCostMicros: 2,
    estimatedOutputCostMicros: 8,
    qualityScore: 84,
    speedScore: 85,
    longContextScore: 80,
    codegenScore: 86
  },
  {
    provider: 'openai',
    model: 'gpt-5',
    reasoningEffort: 'high',
    estimatedInputCostMicros: 12,
    estimatedOutputCostMicros: 48,
    qualityScore: 95,
    speedScore: 65,
    longContextScore: 96,
    codegenScore: 95
  },
  {
    provider: 'anthropic',
    model: 'claude-sonnet-latest',
    reasoningEffort: 'high',
    estimatedInputCostMicros: 9,
    estimatedOutputCostMicros: 38,
    qualityScore: 93,
    speedScore: 70,
    longContextScore: 95,
    codegenScore: 92
  },
  {
    provider: 'local',
    model: 'local-balanced',
    reasoningEffort: 'low',
    estimatedInputCostMicros: 1,
    estimatedOutputCostMicros: 1,
    qualityScore: 62,
    speedScore: 92,
    longContextScore: 55,
    codegenScore: 58
  }
];

function preferenceWeights(preference: ModelPreference): {
  quality: number;
  speed: number;
  cost: number;
} {
  if (preference === 'quality') return { quality: 0.6, speed: 0.15, cost: 0.25 };
  if (preference === 'cost') return { quality: 0.25, speed: 0.25, cost: 0.5 };
  return { quality: 0.45, speed: 0.25, cost: 0.3 };
}

function planBudgetConstraint(plan: PlanName): number {
  if (plan === 'enterprise') return 60;
  if (plan === 'team') return 48;
  if (plan === 'pro') return 32;
  return 6;
}

function scoreModel(
  model: ModelCatalogEntry,
  input: Required<
    Pick<ModelRoutingInput, 'preference' | 'requiresCodeGeneration' | 'requiresLongContext'>
  > &
    Pick<ModelRoutingInput, 'maxLatencyMs' | 'plan'>
): number {
  const weights = preferenceWeights(input.preference);
  const unitCost = model.estimatedInputCostMicros + model.estimatedOutputCostMicros;
  const costScore = Math.max(0, 100 - unitCost);

  let score =
    weights.quality * model.qualityScore +
    weights.speed * model.speedScore +
    weights.cost * costScore;

  if (input.requiresCodeGeneration) score += model.codegenScore * 0.1;
  if (input.requiresLongContext) score += model.longContextScore * 0.1;

  if (input.maxLatencyMs && input.maxLatencyMs < 600 && model.speedScore < 70) {
    score -= 12;
  }

  if (unitCost > planBudgetConstraint(input.plan)) {
    score -= 40;
  }

  return score;
}

export function routeModel(input: ModelRoutingInput): RoutedModel {
  const resolvedPreference = input.preference ?? 'balanced';
  const resolvedCodegen = input.requiresCodeGeneration ?? true;
  const resolvedLongContext = input.requiresLongContext ?? true;

  const scored = MODEL_CATALOG.map((model) => ({
    model,
    score: scoreModel(model, {
      plan: input.plan,
      preference: resolvedPreference,
      requiresCodeGeneration: resolvedCodegen,
      requiresLongContext: resolvedLongContext,
      maxLatencyMs: input.maxLatencyMs
    })
  })).sort((left, right) => right.score - left.score);

  const selected = scored[0]?.model ?? MODEL_CATALOG[0];
  return {
    provider: selected.provider,
    model: selected.model,
    reasoningEffort: selected.reasoningEffort,
    estimatedInputCostMicros: selected.estimatedInputCostMicros,
    estimatedOutputCostMicros: selected.estimatedOutputCostMicros,
    rationale:
      `preference=${resolvedPreference}; plan=${input.plan}; ` +
      `codegen=${String(resolvedCodegen)}; long_context=${String(resolvedLongContext)}`
  };
}
