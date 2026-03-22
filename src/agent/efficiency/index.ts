import { createHash } from 'node:crypto';
import type { ContextPackage, RetrievalStrategy } from '../../context-engine/retrieval.js';
import { CostEstimator } from '../planner/costEstimator.js';
import {
  DEFAULT_CHARS_PER_TOKEN,
  estimateCharsForTokens,
  estimateTextTokens,
  estimateTokensFromChars
} from './tokens.js';

export type AgentBudgetSummary = {
  budget_tokens?: number;
  budget_usd?: number;
  max_context_units?: number;
  budget_chars: number;
  chars_per_token: number;
};

export type AgentTokenUsageSummary = {
  system_tokens: number;
  requirement_tokens: number;
  context_tokens: number;
  planning_tokens: number;
  validation_tokens: number;
  generation_input_tokens: number;
  generation_output_tokens: number;
  generation_total_tokens: number;
  estimated_input_tokens: number;
  estimated_output_tokens: number;
  estimated_total_tokens: number;
  actual_input_tokens?: number;
  actual_output_tokens?: number;
  actual_total_tokens?: number;
};

export type AgentCostBreakdown = {
  provider?: string;
  model: string;
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  input_usd: number;
  output_usd: number;
  total_usd: number;
  estimated: boolean;
};

export type AgentCacheEffectiveness = {
  cache_enabled: boolean;
  retrieval_corpus_hit: boolean | null;
  context_index_hit: boolean | null;
  reuse_ratio: number;
};

export type AgentWasteDriver = {
  category:
    | 'context'
    | 'prompt_overhead'
    | 'validation'
    | 'output'
    | 'cache_miss'
    | 'model_choice'
    | 'tooling'
    | 'mcp'
    | 'subagent';
  label: string;
  tokens: number;
  share: number;
  detail?: string;
};

export type AgentOptimizationRecommendation = {
  action:
    | 'reduce_context_scope'
    | 'switch_profile'
    | 'reuse_cache'
    | 'compress_excerpts'
    | 'lower_cost_model'
    | 'split_task'
    | 'stabilize_prompt_prefix'
    | 'segment_cached_prefix'
    | 'prefer_cli_over_mcp'
    | 'trim_tool_definitions'
    | 'reduce_subagent_fanout'
    | 'reuse_prompt_template';
  title: string;
  rationale: string;
  impact: 'low' | 'medium' | 'high';
  estimated_token_savings: number;
  estimated_cost_savings_usd: number;
};

export type AgentProviderCacheHint = {
  provider: string;
  summary: string;
  estimated_cacheable_tokens: number;
  opportunities: string[];
};

export type AgentOptimizationReport = {
  schema_version: 1;
  generated_at: string;
  recommended_profile: 'safe' | 'balanced' | 'lean';
  risk_level: 'low' | 'medium' | 'high';
  risk_reasons: string[];
  savings_opportunity: {
    tokens: number;
    usd: number;
    percent: number;
  };
  provider_cache_hint?: AgentProviderCacheHint;
  recommendations: AgentOptimizationRecommendation[];
  waste_drivers: AgentWasteDriver[];
};

export type AgentRunTrace = {
  schema_version: 1;
  generated_at: string;
  run_id?: string;
  mode: 'profile' | 'run';
  requirement: string;
  llm: {
    provider?: string;
    model: string;
  };
  budget: AgentBudgetSummary;
  retrieval: {
    strategy: RetrievalStrategy;
    selected_units: number;
    skipped_units: number;
    truncated: boolean;
    selected_ids: string[];
    supplemental_sources_count?: number;
    supplemental_source_ids?: string[];
    exclusion_reasons: Record<string, number>;
    chars_budget: number;
    chars_used: number;
    tokens_budget: number;
    tokens_used: number;
    cache: AgentCacheEffectiveness;
  };
  prompt: {
    prompt_fingerprint: string;
    included_segments: number;
    compressed_segments: number;
    pruned_segments: number;
    compression_ratio: number;
    cached_tokens: number;
    tool_definition_tokens: number;
    mcp_output_tokens: number;
    token_usage: AgentTokenUsageSummary;
  };
  execution?: {
    subagent_count: number;
    import_source?: string;
  };
  cost: {
    estimated?: AgentCostBreakdown;
    actual?: AgentCostBreakdown;
    budget_status: 'within_budget' | 'near_budget' | 'over_budget' | 'unknown';
  };
  optimization: AgentOptimizationReport;
};

export type AgentRunTraceInput = {
  mode: AgentRunTrace['mode'];
  runId?: string;
  requirement: string;
  contextPackage: ContextPackage;
  strategy: RetrievalStrategy;
  provider?: string;
  model?: string;
  modelPreference?: 'balanced' | 'quality' | 'cost';
  budgetTokens?: number;
  budgetUsd?: number;
  maxContextUnits?: number;
  systemPrompt?: string;
  planningText?: string;
  estimatedOutputTokens?: number;
  validationCommands?: string[];
  actualInputTokens?: number;
  actualOutputTokens?: number;
  compressedSegments?: number;
  cachedTokens?: number;
  toolDefinitionTokens?: number;
  mcpOutputTokens?: number;
  subagentCount?: number;
  importSource?: string;
  cache?: Partial<AgentCacheEffectiveness>;
};

const MODEL_ROUTING_DEFAULTS: Record<
  string,
  {
    balanced: string;
    quality: string;
    cost: string;
  }
> = {
  openai: {
    balanced: 'gpt-4o-mini',
    quality: 'gpt-4o',
    cost: 'gpt-4o-mini'
  },
  anthropic: {
    balanced: 'claude-3-5-sonnet-latest',
    quality: 'claude-3-5-sonnet-latest',
    cost: 'claude-3-haiku'
  },
  gemini: {
    balanced: 'gemini-2.0-flash',
    quality: 'gemini-1.5-pro',
    cost: 'gemini-2.0-flash'
  },
  ollama: {
    balanced: 'llama3.1',
    quality: 'llama3.1',
    cost: 'llama3.1'
  },
  mock: {
    balanced: 'mock.local_agent_smoke_v1',
    quality: 'mock.local_agent_smoke_v1',
    cost: 'mock.local_agent_smoke_v1'
  }
};

const costEstimator = new CostEstimator({
  customPricing: [
    {
      model: 'gpt-4o',
      inputCostPer1k: 0.005,
      outputCostPer1k: 0.015,
      maxContextTokens: 128_000,
      maxOutputTokens: 16_384
    },
    {
      model: 'gpt-4o-mini',
      inputCostPer1k: 0.00015,
      outputCostPer1k: 0.0006,
      maxContextTokens: 128_000,
      maxOutputTokens: 16_384
    },
    {
      model: 'claude-3-5-sonnet-latest',
      inputCostPer1k: 0.003,
      outputCostPer1k: 0.015,
      maxContextTokens: 200_000,
      maxOutputTokens: 8_192
    },
    {
      model: 'claude-3-haiku',
      inputCostPer1k: 0.00025,
      outputCostPer1k: 0.00125,
      maxContextTokens: 200_000,
      maxOutputTokens: 8_192
    },
    {
      model: 'gemini-1.5-pro',
      inputCostPer1k: 0.00125,
      outputCostPer1k: 0.005,
      maxContextTokens: 1_000_000,
      maxOutputTokens: 8_192
    },
    {
      model: 'gemini-2.0-flash',
      inputCostPer1k: 0.0001,
      outputCostPer1k: 0.0004,
      maxContextTokens: 1_000_000,
      maxOutputTokens: 8_192
    },
    {
      model: 'mock.local_agent_smoke_v1',
      inputCostPer1k: 0,
      outputCostPer1k: 0,
      maxContextTokens: 128_000,
      maxOutputTokens: 16_384
    },
    {
      model: 'llama3.1',
      inputCostPer1k: 0,
      outputCostPer1k: 0,
      maxContextTokens: 128_000,
      maxOutputTokens: 8_192
    }
  ]
});

function nowIso(): string {
  return new Date().toISOString();
}

function sha256Hex(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function roundUsd(value: number): number {
  return Math.round(value * 100_000) / 100_000;
}

function resolveModel(
  provider: string | undefined,
  model: string | undefined,
  modelPreference: 'balanced' | 'quality' | 'cost' | undefined
): string {
  if (model && model.trim().length > 0) return model.trim();
  const key = provider?.trim() ?? 'mock';
  const family = MODEL_ROUTING_DEFAULTS[key] ?? MODEL_ROUTING_DEFAULTS.mock;
  const preference = modelPreference ?? 'balanced';
  return family?.[preference] ?? MODEL_ROUTING_DEFAULTS.mock!.balanced;
}

function estimateValidationTokens(commands: string[] | undefined): number {
  if (!commands || commands.length === 0) return 0;
  return commands.reduce((sum, command) => {
    const commandTokens = estimateTextTokens(command);
    return sum + commandTokens + 120;
  }, 0);
}

function buildExclusionReasonCounts(pkg: ContextPackage): Record<string, number> {
  const counts: Record<string, number> = {};
  const exclusions = pkg.explanation?.exclusions ?? pkg.diagnostics?.exclusions ?? [];
  for (const exclusion of exclusions) {
    counts[exclusion.reason] = (counts[exclusion.reason] ?? 0) + 1;
  }
  return counts;
}

function estimateCostBreakdown(options: {
  provider?: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  estimated: boolean;
}): AgentCostBreakdown | undefined {
  const pricing = costEstimator.getModelPricing(options.model);
  if (!pricing) {
    if (options.provider === 'ollama' || options.provider === 'mock') {
      return {
        ...(options.provider ? { provider: options.provider } : {}),
        model: options.model,
        input_tokens: options.inputTokens,
        output_tokens: options.outputTokens,
        total_tokens: options.inputTokens + options.outputTokens,
        input_usd: 0,
        output_usd: 0,
        total_usd: 0,
        estimated: options.estimated
      };
    }
    return undefined;
  }

  const inputUsd = (options.inputTokens / 1000) * pricing.inputCostPer1k;
  const outputUsd = (options.outputTokens / 1000) * pricing.outputCostPer1k;
  return {
    ...(options.provider ? { provider: options.provider } : {}),
    model: options.model,
    input_tokens: options.inputTokens,
    output_tokens: options.outputTokens,
    total_tokens: options.inputTokens + options.outputTokens,
    input_usd: roundUsd(inputUsd),
    output_usd: roundUsd(outputUsd),
    total_usd: roundUsd(inputUsd + outputUsd),
    estimated: options.estimated
  };
}

function buildRisk(options: {
  contextPackage: ContextPackage;
  tokenUsage: AgentTokenUsageSummary;
  budgetTokens?: number;
  validationCommands?: string[];
  mcpOutputTokens?: number;
  subagentCount?: number;
}): { level: 'low' | 'medium' | 'high'; reasons: string[] } {
  const reasons: string[] = [];
  const selectedUnits = options.contextPackage.units.length;
  const truncated = options.contextPackage.truncated;
  const totalTokens =
    options.tokenUsage.actual_total_tokens ?? options.tokenUsage.estimated_total_tokens;

  if (truncated) reasons.push('Context package was truncated by budget or unit cap.');
  if (
    (options.contextPackage.budget.max_units ?? 0) > 0 &&
    selectedUnits >= options.contextPackage.budget.max_units
  ) {
    reasons.push('Context package is operating at the max-context-units ceiling.');
  }
  if (
    options.budgetTokens !== undefined &&
    options.budgetTokens > 0 &&
    totalTokens >= Math.floor(options.budgetTokens * 0.9)
  ) {
    reasons.push('Estimated token usage is close to the configured token budget.');
  }
  if (selectedUnits >= 14) reasons.push('Large context selection increases spillover risk.');
  if ((options.validationCommands?.length ?? 0) >= 3) {
    reasons.push('Multiple validation commands increase repair-loop cost.');
  }
  if ((options.mcpOutputTokens ?? 0) >= 180) {
    reasons.push('MCP output overhead is high enough to distort the prompt budget.');
  }
  if ((options.subagentCount ?? 0) >= 3) {
    reasons.push('Subagent fan-out can multiply cost without guaranteed quality gains.');
  }

  if (reasons.length >= 3) return { level: 'high', reasons };
  if (reasons.length >= 1) return { level: 'medium', reasons };
  return { level: 'low', reasons: ['No major cost or truncation risk signals detected.'] };
}

function buildWasteDrivers(options: {
  contextPackage: ContextPackage;
  tokenUsage: AgentTokenUsageSummary;
  cache: AgentCacheEffectiveness;
  modelPreference?: 'balanced' | 'quality' | 'cost';
  toolDefinitionTokens: number;
  mcpOutputTokens: number;
  subagentCount: number;
}): AgentWasteDriver[] {
  const total =
    options.tokenUsage.actual_total_tokens ?? options.tokenUsage.estimated_total_tokens ?? 0;
  const drivers: Array<Omit<AgentWasteDriver, 'share'>> = [];

  if (options.tokenUsage.context_tokens > 0) {
    drivers.push({
      category: 'context',
      label: 'Retrieved context',
      tokens: options.tokenUsage.context_tokens,
      detail: `${options.contextPackage.units.length} units selected`
    });
  }
  const promptOverhead = options.tokenUsage.system_tokens + options.tokenUsage.planning_tokens;
  if (promptOverhead > 0) {
    drivers.push({
      category: 'prompt_overhead',
      label: 'System and planning overhead',
      tokens: promptOverhead,
      detail: 'Static prompt scaffolding and deterministic planning text'
    });
  }
  if (options.tokenUsage.validation_tokens > 0) {
    drivers.push({
      category: 'validation',
      label: 'Validation loop',
      tokens: options.tokenUsage.validation_tokens,
      detail: 'Estimated validation overhead across configured commands'
    });
  }
  if (options.tokenUsage.generation_output_tokens > 0) {
    drivers.push({
      category: 'output',
      label: 'Model output',
      tokens: options.tokenUsage.generation_output_tokens,
      detail: 'Completion tokens generated by the LLM'
    });
  }
  if (options.toolDefinitionTokens > 0) {
    drivers.push({
      category: 'tooling',
      label: 'Tool definitions',
      tokens: options.toolDefinitionTokens,
      detail: 'Schema and tool contract tokens shipped with the prompt'
    });
  }
  if (options.mcpOutputTokens > 0) {
    drivers.push({
      category: 'mcp',
      label: 'MCP output overhead',
      tokens: options.mcpOutputTokens,
      detail: 'Tool/server responses that expanded the prompt before generation'
    });
  }
  if (options.subagentCount > 1) {
    drivers.push({
      category: 'subagent',
      label: 'Subagent fan-out',
      tokens: Math.max(0, Math.round((options.subagentCount - 1) * 180)),
      detail: `${options.subagentCount} agents participated in the session`
    });
  }
  if (options.cache.cache_enabled && options.cache.reuse_ratio < 0.5) {
    const cacheMissTokens = Math.max(0, Math.round(options.tokenUsage.context_tokens * 0.2));
    drivers.push({
      category: 'cache_miss',
      label: 'Low cache reuse',
      tokens: cacheMissTokens,
      detail: 'Retrieval cache misses leave repeated context selection on the table'
    });
  }
  if (options.modelPreference === 'quality') {
    drivers.push({
      category: 'model_choice',
      label: 'Quality-biased routing',
      tokens: Math.max(0, Math.round((options.tokenUsage.generation_total_tokens || total) * 0.1)),
      detail: 'A quality-first profile can be more expensive than a balanced or cost profile'
    });
  }

  const denominator = Math.max(
    1,
    drivers.reduce((sum, driver) => sum + Math.max(0, driver.tokens), 0)
  );
  return drivers
    .filter((driver) => driver.tokens > 0)
    .sort((left, right) => right.tokens - left.tokens || left.label.localeCompare(right.label))
    .map((driver) => ({
      ...driver,
      share: Number((driver.tokens / denominator).toFixed(4))
    }));
}

function buildProviderCacheHint(options: {
  provider?: string;
  promptOverheadTokens: number;
  cachedTokens: number;
  toolDefinitionTokens: number;
  mcpOutputTokens: number;
}): AgentProviderCacheHint | undefined {
  const provider = options.provider?.trim().toLowerCase();
  if (!provider) return undefined;

  if (provider === 'openai') {
    const cacheableTokens = Math.max(
      0,
      options.promptOverheadTokens + options.toolDefinitionTokens - options.cachedTokens
    );
    return {
      provider,
      summary:
        'OpenAI prompt caching favors exact stable prefixes; keep reusable system instructions and tool schemas ahead of volatile task state.',
      estimated_cacheable_tokens: cacheableTokens,
      opportunities: [
        'Stabilize the system/tool prefix so retries hit the same prompt fingerprint.',
        'Use prompt_cache_key style grouping for repeated task families.',
        'Move changing workspace state after the cached prefix.'
      ]
    };
  }

  if (provider === 'anthropic') {
    const cacheableTokens = Math.max(
      0,
      options.promptOverheadTokens + options.toolDefinitionTokens - options.mcpOutputTokens
    );
    return {
      provider,
      summary:
        'Anthropic prompt caching works best with explicit cache-control breakpoints; keep MCP output and volatile file state outside the cached prefix.',
      estimated_cacheable_tokens: cacheableTokens,
      opportunities: [
        'Place long-lived instructions in a cached block before task-specific content.',
        'Keep MCP responses out of the cached prefix whenever equivalent CLI access exists.',
        'Reuse stable tool definitions across similar runs.'
      ]
    };
  }

  if (options.promptOverheadTokens + options.toolDefinitionTokens <= 0) return undefined;
  return {
    provider,
    summary:
      'A stable prompt prefix and reusable instruction templates can lower repeated prompt overhead across runs.',
    estimated_cacheable_tokens: Math.max(
      0,
      options.promptOverheadTokens + options.toolDefinitionTokens - options.cachedTokens
    ),
    opportunities: [
      'Move repeated instructions into shared templates or skills.',
      'Avoid resending unchanged tool contracts for each run.'
    ]
  };
}

function buildRecommendations(options: {
  contextPackage: ContextPackage;
  cache: AgentCacheEffectiveness;
  wasteDrivers: AgentWasteDriver[];
  estimatedCost?: AgentCostBreakdown;
  modelPreference?: 'balanced' | 'quality' | 'cost';
  riskLevel: 'low' | 'medium' | 'high';
  provider?: string;
  promptOverheadTokens: number;
  cachedTokens: number;
  toolDefinitionTokens: number;
  mcpOutputTokens: number;
  subagentCount: number;
  providerCacheHint?: AgentProviderCacheHint;
}): AgentOptimizationRecommendation[] {
  const recommendations: AgentOptimizationRecommendation[] = [];
  const budgetExclusions =
    options.contextPackage.explanation?.exclusions.filter(
      (item) => item.reason === 'budget' || item.reason === 'max_units'
    ).length ?? 0;
  const estimatedContextSavings = Math.max(
    0,
    Math.round(
      (options.contextPackage.budget.tokens?.used ??
        estimateTokensFromChars(options.contextPackage.budget.used)) * 0.2
    )
  );
  const costPerToken = options.estimatedCost
    ? options.estimatedCost.total_usd / Math.max(1, options.estimatedCost.total_tokens)
    : 0;

  if (options.contextPackage.units.length >= 10 || budgetExclusions > 0) {
    recommendations.push({
      action: 'reduce_context_scope',
      title: 'Reduce context scope before execution',
      rationale:
        'The current selection is large enough to create prompt drag. Narrowing components or goals should cut spend without removing core context.',
      impact: budgetExclusions > 0 ? 'high' : 'medium',
      estimated_token_savings: estimatedContextSavings,
      estimated_cost_savings_usd: roundUsd(estimatedContextSavings * costPerToken)
    });
  }

  if (options.contextPackage.truncated) {
    recommendations.push({
      action: 'compress_excerpts',
      title: 'Compress long excerpts into thinner summaries',
      rationale:
        'The package is already truncating. Shortening file excerpts should preserve coverage while avoiding hard cutoffs.',
      impact: 'high',
      estimated_token_savings: Math.max(80, Math.round(estimatedContextSavings * 0.8)),
      estimated_cost_savings_usd: roundUsd(
        Math.max(80, Math.round(estimatedContextSavings * 0.8)) * costPerToken
      )
    });
  }

  if (options.cache.cache_enabled && options.cache.reuse_ratio < 0.5) {
    recommendations.push({
      action: 'reuse_cache',
      title: 'Warm and reuse retrieval caches',
      rationale:
        'Low cache reuse suggests repeated retrieval work. Reusing cached corpus/index artifacts lowers avoidable prompt preparation and selection churn.',
      impact: 'medium',
      estimated_token_savings: Math.max(40, Math.round(estimatedContextSavings * 0.5)),
      estimated_cost_savings_usd: roundUsd(
        Math.max(40, Math.round(estimatedContextSavings * 0.5)) * costPerToken
      )
    });
  }

  if (
    options.provider === 'openai' &&
    options.promptOverheadTokens + options.toolDefinitionTokens >= 220
  ) {
    const cacheableTokens = Math.max(
      80,
      options.providerCacheHint?.estimated_cacheable_tokens ??
        options.promptOverheadTokens + options.toolDefinitionTokens - options.cachedTokens
    );
    recommendations.push({
      action: 'stabilize_prompt_prefix',
      title: 'Stabilize the OpenAI prompt prefix',
      rationale:
        'Repeated exact-prefix prompts can be cached. Move static instructions and tool contracts into a stable prefix and reuse them across runs.',
      impact: 'high',
      estimated_token_savings: cacheableTokens,
      estimated_cost_savings_usd: roundUsd(cacheableTokens * costPerToken)
    });
  }

  if (
    options.provider === 'anthropic' &&
    options.promptOverheadTokens + options.toolDefinitionTokens >= 180
  ) {
    const cacheableTokens = Math.max(
      60,
      options.providerCacheHint?.estimated_cacheable_tokens ??
        options.promptOverheadTokens + options.toolDefinitionTokens - options.mcpOutputTokens
    );
    recommendations.push({
      action: 'segment_cached_prefix',
      title: 'Add Anthropic cache-control boundaries',
      rationale:
        'Separate stable instructions from volatile MCP/file output so the cached prefix survives across retries and related tasks.',
      impact: 'high',
      estimated_token_savings: cacheableTokens,
      estimated_cost_savings_usd: roundUsd(cacheableTokens * costPerToken)
    });
  }

  if (options.toolDefinitionTokens >= 120) {
    recommendations.push({
      action: 'trim_tool_definitions',
      title: 'Trim oversized tool definitions',
      rationale:
        'Large tool contracts create repeated prompt drag. Keep only the tools needed for this run or switch to a thinner wrapper.',
      impact: 'medium',
      estimated_token_savings: Math.max(40, Math.round(options.toolDefinitionTokens * 0.5)),
      estimated_cost_savings_usd: roundUsd(
        Math.max(40, Math.round(options.toolDefinitionTokens * 0.5)) * costPerToken
      )
    });
  }

  if (options.mcpOutputTokens >= 120) {
    recommendations.push({
      action: 'prefer_cli_over_mcp',
      title: 'Prefer CLI execution over chatty MCP calls',
      rationale:
        'Equivalent filesystem or shell access is usually cheaper than routing high-volume tool output back through the prompt window.',
      impact: 'medium',
      estimated_token_savings: Math.max(60, Math.round(options.mcpOutputTokens * 0.6)),
      estimated_cost_savings_usd: roundUsd(
        Math.max(60, Math.round(options.mcpOutputTokens * 0.6)) * costPerToken
      )
    });
  }

  if (options.subagentCount > 1) {
    recommendations.push({
      action: 'reduce_subagent_fanout',
      title: 'Reduce subagent fan-out',
      rationale:
        'Multiple agents should only be used when measured success-per-token improves. Default to a single review-first agent for bounded coding tasks.',
      impact: options.subagentCount >= 3 ? 'high' : 'medium',
      estimated_token_savings: Math.max(80, Math.round((options.subagentCount - 1) * 180)),
      estimated_cost_savings_usd: roundUsd(
        Math.max(80, Math.round((options.subagentCount - 1) * 180)) * costPerToken
      )
    });
  }

  if (
    options.promptOverheadTokens >= 260 &&
    options.cachedTokens < options.promptOverheadTokens * 0.2
  ) {
    recommendations.push({
      action: 'reuse_prompt_template',
      title: 'Move repeated instructions into a reusable skill/template',
      rationale:
        'High static overhead with low cache reuse usually means the same instructions are being resent. Capture them once and reuse a thinner handle.',
      impact: 'medium',
      estimated_token_savings: Math.max(60, Math.round(options.promptOverheadTokens * 0.4)),
      estimated_cost_savings_usd: roundUsd(
        Math.max(60, Math.round(options.promptOverheadTokens * 0.4)) * costPerToken
      )
    });
  }

  if (options.modelPreference !== 'cost' && options.riskLevel !== 'high') {
    recommendations.push({
      action: 'lower_cost_model',
      title: 'Try a lower-cost routing profile',
      rationale:
        'The run does not show high-risk signals. A balanced or cost-biased model route should reduce spend while preserving reliability for routine edits.',
      impact: 'medium',
      estimated_token_savings: 0,
      estimated_cost_savings_usd: roundUsd((options.estimatedCost?.total_usd ?? 0) * 0.3)
    });
  }

  if (options.contextPackage.strategy !== 'hybrid-v2' && options.contextPackage.units.length >= 8) {
    recommendations.push({
      action: 'switch_profile',
      title: 'Use a narrower retrieval profile',
      rationale:
        'Adaptive retrieval is selecting a wide package. A narrower hybrid profile can lower token load for well-bounded coding tasks.',
      impact: 'medium',
      estimated_token_savings: Math.max(60, Math.round(estimatedContextSavings * 0.6)),
      estimated_cost_savings_usd: roundUsd(
        Math.max(60, Math.round(estimatedContextSavings * 0.6)) * costPerToken
      )
    });
  }

  if (options.contextPackage.units.length >= 12 || options.riskLevel === 'high') {
    recommendations.push({
      action: 'split_task',
      title: 'Split the task into staged runs',
      rationale:
        'Large context packages and repair-heavy flows are usually cheaper when broken into retrieval, implementation, and validation stages.',
      impact: 'high',
      estimated_token_savings: Math.max(100, Math.round(estimatedContextSavings)),
      estimated_cost_savings_usd: roundUsd(
        Math.max(100, Math.round(estimatedContextSavings)) * costPerToken
      )
    });
  }

  return recommendations.slice(0, 6);
}

export function resolveAgentBudget(options: {
  budgetChars?: number;
  budgetTokens?: number;
  charsPerToken?: number;
}): {
  budget_chars: number;
  budget_tokens: number;
  chars_per_token: number;
} {
  const charsPerToken = options.charsPerToken ?? DEFAULT_CHARS_PER_TOKEN;
  const budgetChars =
    options.budgetChars ??
    (options.budgetTokens !== undefined
      ? estimateCharsForTokens(options.budgetTokens, charsPerToken)
      : estimateCharsForTokens(1500, charsPerToken));
  const budgetTokens = options.budgetTokens ?? estimateTokensFromChars(budgetChars, charsPerToken);
  return {
    budget_chars: budgetChars,
    budget_tokens: budgetTokens,
    chars_per_token: charsPerToken
  };
}

export function buildAgentRunTrace(options: AgentRunTraceInput): AgentRunTrace {
  const charsPerToken =
    options.contextPackage.budget.tokens?.chars_per_token ?? DEFAULT_CHARS_PER_TOKEN;
  const selectedIds = options.contextPackage.units.map((entry) => entry.unit.id);
  const exclusionReasons = buildExclusionReasonCounts(options.contextPackage);
  const skippedUnits = Object.values(exclusionReasons).reduce((sum, value) => sum + value, 0);
  const budgetTokens =
    options.budgetTokens ??
    options.contextPackage.budget.tokens?.requested ??
    estimateTokensFromChars(options.contextPackage.budget.chars, charsPerToken);
  const usedTokens =
    options.contextPackage.budget.tokens?.used ??
    estimateTokensFromChars(options.contextPackage.budget.used, charsPerToken);
  const systemTokens = estimateTextTokens(options.systemPrompt ?? '', charsPerToken);
  const requirementTokens = estimateTextTokens(options.requirement, charsPerToken);
  const planningTokens = estimateTextTokens(options.planningText ?? '', charsPerToken);
  const toolDefinitionTokens = Math.max(0, options.toolDefinitionTokens ?? 0);
  const mcpOutputTokens = Math.max(0, options.mcpOutputTokens ?? 0);
  const validationTokens = estimateValidationTokens(options.validationCommands);
  const estimatedOutputTokens =
    options.estimatedOutputTokens ??
    Math.max(200, Math.min(1600, Math.round((usedTokens + requirementTokens) * 0.35)));
  const estimatedInputTokens =
    systemTokens +
    requirementTokens +
    usedTokens +
    planningTokens +
    toolDefinitionTokens +
    mcpOutputTokens;
  const actualInputTokens = options.actualInputTokens;
  const actualOutputTokens = options.actualOutputTokens;
  const actualTotalTokens =
    actualInputTokens !== undefined || actualOutputTokens !== undefined
      ? (actualInputTokens ?? 0) + (actualOutputTokens ?? 0)
      : undefined;
  const model = resolveModel(options.provider, options.model, options.modelPreference);
  const cache: AgentCacheEffectiveness = {
    cache_enabled: options.cache?.cache_enabled ?? true,
    retrieval_corpus_hit: options.cache?.retrieval_corpus_hit ?? null,
    context_index_hit: options.cache?.context_index_hit ?? null,
    reuse_ratio:
      options.cache?.reuse_ratio ??
      [options.cache?.retrieval_corpus_hit, options.cache?.context_index_hit].filter(
        (value) => value === true
      ).length / 2
  };
  const cachedTokens = Math.max(
    0,
    options.cachedTokens ??
      Math.round((systemTokens + planningTokens + toolDefinitionTokens) * cache.reuse_ratio * 0.6)
  );
  const promptFingerprint = sha256Hex(
    [
      options.provider ?? '',
      model,
      options.systemPrompt ?? '',
      options.planningText ?? '',
      options.contextPackage.units.map((entry) => entry.unit.id).join(','),
      options.contextPackage.supplemental_sources?.map((source) => source.id).join(',') ?? ''
    ].join('\n')
  );
  const providerCacheHint = buildProviderCacheHint({
    ...(options.provider ? { provider: options.provider } : {}),
    promptOverheadTokens: systemTokens + planningTokens,
    cachedTokens,
    toolDefinitionTokens,
    mcpOutputTokens
  });

  const tokenUsage: AgentTokenUsageSummary = {
    system_tokens: systemTokens,
    requirement_tokens: requirementTokens,
    context_tokens: usedTokens,
    planning_tokens: planningTokens,
    validation_tokens: validationTokens,
    generation_input_tokens: actualInputTokens ?? estimatedInputTokens,
    generation_output_tokens: actualOutputTokens ?? estimatedOutputTokens,
    generation_total_tokens:
      (actualInputTokens ?? estimatedInputTokens) + (actualOutputTokens ?? estimatedOutputTokens),
    estimated_input_tokens: estimatedInputTokens,
    estimated_output_tokens: estimatedOutputTokens,
    estimated_total_tokens: estimatedInputTokens + estimatedOutputTokens + validationTokens,
    ...(actualInputTokens !== undefined ? { actual_input_tokens: actualInputTokens } : {}),
    ...(actualOutputTokens !== undefined ? { actual_output_tokens: actualOutputTokens } : {}),
    ...(actualTotalTokens !== undefined ? { actual_total_tokens: actualTotalTokens } : {})
  };

  const estimatedCost = estimateCostBreakdown({
    ...(options.provider ? { provider: options.provider } : {}),
    model,
    inputTokens: tokenUsage.estimated_input_tokens,
    outputTokens: tokenUsage.estimated_output_tokens,
    estimated: true
  });
  const actualCost =
    actualInputTokens !== undefined || actualOutputTokens !== undefined
      ? estimateCostBreakdown({
          ...(options.provider ? { provider: options.provider } : {}),
          model,
          inputTokens: actualInputTokens ?? 0,
          outputTokens: actualOutputTokens ?? 0,
          estimated: false
        })
      : undefined;

  const risk = buildRisk({
    contextPackage: options.contextPackage,
    tokenUsage,
    ...(options.budgetTokens !== undefined ? { budgetTokens: options.budgetTokens } : {}),
    ...(options.validationCommands ? { validationCommands: options.validationCommands } : {}),
    mcpOutputTokens,
    ...(options.subagentCount !== undefined ? { subagentCount: options.subagentCount } : {})
  });
  const wasteDrivers = buildWasteDrivers({
    contextPackage: options.contextPackage,
    tokenUsage,
    cache,
    ...(options.modelPreference ? { modelPreference: options.modelPreference } : {}),
    toolDefinitionTokens,
    mcpOutputTokens,
    subagentCount: options.subagentCount ?? 0
  });
  const recommendations = buildRecommendations({
    contextPackage: options.contextPackage,
    cache,
    wasteDrivers,
    ...(estimatedCost ? { estimatedCost } : {}),
    ...(options.modelPreference ? { modelPreference: options.modelPreference } : {}),
    riskLevel: risk.level,
    ...(options.provider ? { provider: options.provider } : {}),
    promptOverheadTokens: systemTokens + planningTokens,
    cachedTokens,
    toolDefinitionTokens,
    mcpOutputTokens,
    subagentCount: options.subagentCount ?? 0,
    ...(providerCacheHint ? { providerCacheHint } : {})
  });
  const savingsTokens = recommendations.reduce(
    (sum, recommendation) => sum + recommendation.estimated_token_savings,
    0
  );
  const savingsUsd = recommendations.reduce(
    (sum, recommendation) => sum + recommendation.estimated_cost_savings_usd,
    0
  );
  const baselineTokens = Math.max(
    1,
    tokenUsage.actual_total_tokens ?? tokenUsage.estimated_total_tokens
  );
  const optimization: AgentOptimizationReport = {
    schema_version: 1,
    generated_at: nowIso(),
    recommended_profile:
      risk.level === 'high'
        ? 'safe'
        : savingsTokens >= Math.round(baselineTokens * 0.3)
          ? 'lean'
          : 'balanced',
    risk_level: risk.level,
    risk_reasons: risk.reasons,
    savings_opportunity: {
      tokens: savingsTokens,
      usd: roundUsd(savingsUsd),
      percent: Number((savingsTokens / baselineTokens).toFixed(4))
    },
    ...(providerCacheHint ? { provider_cache_hint: providerCacheHint } : {}),
    recommendations,
    waste_drivers: wasteDrivers
  };

  const tokenBudgetStatusSource =
    actualTotalTokens ?? tokenUsage.estimated_total_tokens ?? tokenUsage.generation_total_tokens;
  let budgetStatus: AgentRunTrace['cost']['budget_status'] = 'unknown';
  if (options.budgetUsd !== undefined && options.budgetUsd > 0) {
    const usd = actualCost?.total_usd ?? estimatedCost?.total_usd ?? 0;
    budgetStatus =
      usd > options.budgetUsd
        ? 'over_budget'
        : usd >= options.budgetUsd * 0.85
          ? 'near_budget'
          : 'within_budget';
  } else if (budgetTokens > 0) {
    budgetStatus =
      tokenBudgetStatusSource > budgetTokens
        ? 'over_budget'
        : tokenBudgetStatusSource >= budgetTokens * 0.85
          ? 'near_budget'
          : 'within_budget';
  }

  return {
    schema_version: 1,
    generated_at: nowIso(),
    ...(options.runId ? { run_id: options.runId } : {}),
    mode: options.mode,
    requirement: options.requirement,
    llm: {
      ...(options.provider ? { provider: options.provider } : {}),
      model
    },
    budget: {
      ...(options.budgetTokens !== undefined ? { budget_tokens: options.budgetTokens } : {}),
      ...(options.budgetUsd !== undefined ? { budget_usd: options.budgetUsd } : {}),
      ...(options.maxContextUnits !== undefined
        ? { max_context_units: options.maxContextUnits }
        : {}),
      budget_chars: options.contextPackage.budget.chars,
      chars_per_token: charsPerToken
    },
    retrieval: {
      strategy: options.strategy,
      selected_units: options.contextPackage.units.length,
      skipped_units: skippedUnits,
      truncated: options.contextPackage.truncated,
      selected_ids: selectedIds,
      ...(options.contextPackage.supplemental_sources
        ? {
            supplemental_sources_count: options.contextPackage.supplemental_sources.length,
            supplemental_source_ids: options.contextPackage.supplemental_sources.map(
              (source) => source.id
            )
          }
        : {}),
      exclusion_reasons: exclusionReasons,
      chars_budget: options.contextPackage.budget.chars,
      chars_used: options.contextPackage.budget.used,
      tokens_budget: budgetTokens,
      tokens_used: usedTokens,
      cache
    },
    prompt: {
      prompt_fingerprint: promptFingerprint,
      included_segments: 2 + options.contextPackage.units.length + (planningTokens > 0 ? 1 : 0),
      compressed_segments: options.compressedSegments ?? 0,
      pruned_segments: (exclusionReasons.budget ?? 0) + (exclusionReasons.max_units ?? 0),
      compression_ratio:
        options.contextPackage.budget.chars > 0
          ? Number(
              (
                1 -
                options.contextPackage.budget.used /
                  Math.max(1, options.contextPackage.budget.chars)
              ).toFixed(4)
            )
          : 0,
      cached_tokens: cachedTokens,
      tool_definition_tokens: toolDefinitionTokens,
      mcp_output_tokens: mcpOutputTokens,
      token_usage: tokenUsage
    },
    execution: {
      subagent_count: options.subagentCount ?? 0,
      ...(options.importSource ? { import_source: options.importSource } : {})
    },
    cost: {
      ...(estimatedCost ? { estimated: estimatedCost } : {}),
      ...(actualCost ? { actual: actualCost } : {}),
      budget_status: budgetStatus
    },
    optimization
  };
}

export {
  DEFAULT_CHARS_PER_TOKEN,
  estimateCharsForTokens,
  estimateTextTokens,
  estimateTokensFromChars
} from './tokens.js';
