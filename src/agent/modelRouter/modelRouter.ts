/**
 * Model Router — Multi-model orchestration with cost-aware routing.
 *
 * Routes AI tasks to the optimal model based on task complexity, cost budget,
 * latency requirements, and historical performance. Supports fallback chains,
 * token budget tracking, and automatic provider failover.
 */

// ── Types ──────────────────────────────────────────────────────────────────

export type ModelProvider = 'openai' | 'anthropic' | 'google' | 'local' | 'custom';
export type TaskComplexity = 'trivial' | 'simple' | 'moderate' | 'complex' | 'expert';

export interface ModelDefinition {
  readonly id: string;
  readonly provider: ModelProvider;
  readonly name: string;
  readonly maxTokens: number;
  readonly costPer1kInput: number;
  readonly costPer1kOutput: number;
  readonly avgLatencyMs: number;
  readonly capabilities: ReadonlySet<string>;
  readonly complexityRange: { min: TaskComplexity; max: TaskComplexity };
  readonly enabled: boolean;
}

export interface RoutingRequest {
  readonly taskId: string;
  readonly complexity: TaskComplexity;
  readonly requiredCapabilities?: string[];
  readonly maxCostUsd?: number;
  readonly maxLatencyMs?: number;
  readonly preferredProvider?: ModelProvider;
  readonly estimatedInputTokens: number;
  readonly estimatedOutputTokens: number;
}

export interface RoutingDecision {
  readonly selectedModel: ModelDefinition;
  readonly estimatedCostUsd: number;
  readonly estimatedLatencyMs: number;
  readonly fallbackChain: ReadonlyArray<ModelDefinition>;
  readonly reason: string;
  readonly score: number;
}

export interface ModelPerformanceRecord {
  readonly modelId: string;
  readonly taskId: string;
  readonly actualLatencyMs: number;
  readonly actualInputTokens: number;
  readonly actualOutputTokens: number;
  readonly actualCostUsd: number;
  readonly success: boolean;
  readonly qualityScore: number;
  readonly timestamp: number;
}

export interface ModelRoutingStats {
  readonly modelId: string;
  readonly totalRequests: number;
  readonly successRate: number;
  readonly avgLatencyMs: number;
  readonly avgCostUsd: number;
  readonly avgQualityScore: number;
  readonly totalCostUsd: number;
}

// ── Complexity Scoring ─────────────────────────────────────────────────────

const COMPLEXITY_SCORES: Record<TaskComplexity, number> = {
  trivial: 1,
  simple: 2,
  moderate: 3,
  complex: 4,
  expert: 5,
};

// ── Model Router ───────────────────────────────────────────────────────────

export class ModelRouter {
  private readonly models: Map<string, ModelDefinition> = new Map();
  private readonly performanceHistory: ModelPerformanceRecord[] = [];
  private readonly maxHistorySize = 10000;

  // Budget tracking per tenant
  private readonly budgetUsage: Map<string, number> = new Map();

  constructor(models?: ModelDefinition[]) {
    if (models) {
      for (const model of models) {
        this.registerModel(model);
      }
    }
  }

  /** Register a model provider. */
  registerModel(model: ModelDefinition): void {
    this.models.set(model.id, model);
  }

  /** Unregister a model. */
  unregisterModel(modelId: string): boolean {
    return this.models.delete(modelId);
  }

  /** Get all registered models. */
  getModels(): ModelDefinition[] {
    return Array.from(this.models.values());
  }

  /** Get only enabled models. */
  getEnabledModels(): ModelDefinition[] {
    return Array.from(this.models.values()).filter((m) => m.enabled);
  }

  /** Estimate cost for a model given token counts. */
  estimateCost(model: ModelDefinition, inputTokens: number, outputTokens: number): number {
    return (model.costPer1kInput * inputTokens + model.costPer1kOutput * outputTokens) / 1000;
  }

  /** Check if a model meets the complexity requirement. */
  private meetsComplexity(model: ModelDefinition, required: TaskComplexity): boolean {
    const requiredScore = COMPLEXITY_SCORES[required];
    const minScore = COMPLEXITY_SCORES[model.complexityRange.min];
    const maxScore = COMPLEXITY_SCORES[model.complexityRange.max];
    return requiredScore >= minScore && requiredScore <= maxScore;
  }

  /** Check if a model has all required capabilities. */
  private meetsCapabilities(model: ModelDefinition, required?: string[]): boolean {
    if (!required || required.length === 0) return true;
    return required.every((cap) => model.capabilities.has(cap));
  }

  /** Score a model for a routing request (higher is better). */
  private scoreModel(model: ModelDefinition, request: RoutingRequest): number {
    const cost = this.estimateCost(model, request.estimatedInputTokens, request.estimatedOutputTokens);
    const stats = this.getModelStats(model.id);

    let score = 100;

    // Cost efficiency (lower cost → higher score)
    score -= cost * 50;

    // Latency penalty
    if (request.maxLatencyMs && model.avgLatencyMs > request.maxLatencyMs) {
      score -= 30;
    }
    score -= (model.avgLatencyMs / 1000) * 5;

    // Historical quality bonus
    if (stats && stats.totalRequests > 5) {
      score += stats.avgQualityScore * 10;
      score += stats.successRate * 20;
    }

    // Provider preference bonus
    if (request.preferredProvider && model.provider === request.preferredProvider) {
      score += 15;
    }

    // Budget constraint
    if (request.maxCostUsd && cost > request.maxCostUsd) {
      score -= 50;
    }

    return Math.max(0, score);
  }

  /**
   * Route a task to the optimal model.
   * Returns the best model and a fallback chain.
   */
  route(request: RoutingRequest): RoutingDecision {
    const candidates = this.getEnabledModels()
      .filter((m) => this.meetsComplexity(m, request.complexity))
      .filter((m) => this.meetsCapabilities(m, request.requiredCapabilities));

    if (candidates.length === 0) {
      throw new Error(
        `No models available for complexity '${request.complexity}' with capabilities: [${request.requiredCapabilities?.join(', ') ?? ''}]`
      );
    }

    // Score and sort candidates
    const scored = candidates
      .map((m) => ({
        model: m,
        score: this.scoreModel(m, request),
        cost: this.estimateCost(m, request.estimatedInputTokens, request.estimatedOutputTokens),
      }))
      .sort((a, b) => b.score - a.score);

    const best = scored[0];
    if (!best) {
      throw new Error('Model routing failed: no candidates after scoring.');
    }
    const fallbacks = scored.slice(1).map((s) => s.model);

    return {
      selectedModel: best.model,
      estimatedCostUsd: best.cost,
      estimatedLatencyMs: best.model.avgLatencyMs,
      fallbackChain: fallbacks,
      reason: this.buildReason(best.model, request, best.score),
      score: best.score,
    };
  }

  /** Build a human-readable reason for the routing decision. */
  private buildReason(model: ModelDefinition, request: RoutingRequest, score: number): string {
    const parts: string[] = [];
    parts.push(`Selected '${model.name}' (score: ${score.toFixed(1)})`);
    parts.push(`complexity: ${request.complexity}`);

    const cost = this.estimateCost(model, request.estimatedInputTokens, request.estimatedOutputTokens);
    parts.push(`est. cost: $${cost.toFixed(4)}`);

    if (request.preferredProvider === model.provider) {
      parts.push('matches preferred provider');
    }

    return parts.join(', ');
  }

  /** Record the actual performance of a model invocation. */
  recordPerformance(record: ModelPerformanceRecord): void {
    this.performanceHistory.push(record);
    if (this.performanceHistory.length > this.maxHistorySize) {
      this.performanceHistory.splice(0, this.performanceHistory.length - this.maxHistorySize);
    }
  }

  /** Get aggregated stats for a model. */
  getModelStats(modelId: string): ModelRoutingStats | null {
    const records = this.performanceHistory.filter((r) => r.modelId === modelId);
    if (records.length === 0) return null;

    const totalRequests = records.length;
    const successCount = records.filter((r) => r.success).length;
    const totalCost = records.reduce((sum, r) => sum + r.actualCostUsd, 0);
    const totalLatency = records.reduce((sum, r) => sum + r.actualLatencyMs, 0);
    const totalQuality = records.reduce((sum, r) => sum + r.qualityScore, 0);

    return {
      modelId,
      totalRequests,
      successRate: successCount / totalRequests,
      avgLatencyMs: totalLatency / totalRequests,
      avgCostUsd: totalCost / totalRequests,
      avgQualityScore: totalQuality / totalRequests,
      totalCostUsd: totalCost,
    };
  }

  /** Get stats for all models. */
  getAllStats(): ModelRoutingStats[] {
    const modelIds = new Set(this.performanceHistory.map((r) => r.modelId));
    const stats: ModelRoutingStats[] = [];
    for (const id of modelIds) {
      const s = this.getModelStats(id);
      if (s) stats.push(s);
    }
    return stats.sort((a, b) => b.totalRequests - a.totalRequests);
  }

  /** Track budget for a tenant. */
  trackBudget(tenantId: string, costUsd: number): void {
    const current = this.budgetUsage.get(tenantId) ?? 0;
    this.budgetUsage.set(tenantId, current + costUsd);
  }

  /** Get budget usage for a tenant. */
  getBudgetUsage(tenantId: string): number {
    return this.budgetUsage.get(tenantId) ?? 0;
  }

  /** Check if tenant is within budget. */
  isWithinBudget(tenantId: string, limitUsd: number): boolean {
    return this.getBudgetUsage(tenantId) < limitUsd;
  }

  /** Reset budget tracking (e.g., monthly reset). */
  resetBudget(tenantId: string): void {
    this.budgetUsage.set(tenantId, 0);
  }

  /** Create default model definitions for common providers. */
  static createDefaults(): ModelDefinition[] {
    return [
      {
        id: 'gpt-4o',
        provider: 'openai',
        name: 'GPT-4o',
        maxTokens: 128000,
        costPer1kInput: 0.005,
        costPer1kOutput: 0.015,
        avgLatencyMs: 3000,
        capabilities: new Set(['code-generation', 'refactoring', 'analysis', 'testing', 'documentation']),
        complexityRange: { min: 'simple', max: 'expert' },
        enabled: true,
      },
      {
        id: 'gpt-4o-mini',
        provider: 'openai',
        name: 'GPT-4o Mini',
        maxTokens: 128000,
        costPer1kInput: 0.00015,
        costPer1kOutput: 0.0006,
        avgLatencyMs: 1500,
        capabilities: new Set(['code-generation', 'refactoring', 'testing', 'documentation']),
        complexityRange: { min: 'trivial', max: 'moderate' },
        enabled: true,
      },
      {
        id: 'claude-sonnet',
        provider: 'anthropic',
        name: 'Claude Sonnet',
        maxTokens: 200000,
        costPer1kInput: 0.003,
        costPer1kOutput: 0.015,
        avgLatencyMs: 2500,
        capabilities: new Set(['code-generation', 'refactoring', 'analysis', 'testing', 'documentation', 'architecture']),
        complexityRange: { min: 'simple', max: 'expert' },
        enabled: true,
      },
      {
        id: 'gemini-pro',
        provider: 'google',
        name: 'Gemini Pro',
        maxTokens: 1000000,
        costPer1kInput: 0.00125,
        costPer1kOutput: 0.005,
        avgLatencyMs: 2000,
        capabilities: new Set(['code-generation', 'refactoring', 'analysis', 'testing', 'documentation']),
        complexityRange: { min: 'trivial', max: 'complex' },
        enabled: true,
      },
    ];
  }
}

// ── Singleton ──────────────────────────────────────────────────────────────

let instance: ModelRouter | null = null;

export function getModelRouter(): ModelRouter {
  if (!instance) {
    instance = new ModelRouter(ModelRouter.createDefaults());
  }
  return instance;
}
