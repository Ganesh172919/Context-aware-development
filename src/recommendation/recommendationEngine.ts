import { createLogger } from '../core/logging/logger.js';

const log = createLogger('recommendation-engine');

export type RecommendationType = 'plugin' | 'workflow' | 'plan_upgrade' | 'validation_profile';

export interface Recommendation {
  type: RecommendationType;
  key: string;
  title: string;
  reason: string;
  confidence: number; // 0..1
  metadata?: Record<string, unknown>;
}

export interface RecommendationContext {
  tenantId?: string;
  repoLanguages?: string[];
  recentFailures?: Array<{ kind: string; message: string }>;
  installedPlugins?: string[];
  workflowsEnabled?: boolean;
  planTier?: string;
}

export class RecommendationEngine {
  recommend(ctx: RecommendationContext): Recommendation[] {
    const recs: Recommendation[] = [];
    const langs = new Set((ctx.repoLanguages ?? []).map((l) => l.toLowerCase()));

    if (langs.has('typescript') || langs.has('javascript')) {
      recs.push({
        type: 'validation_profile',
        key: 'standard_ts',
        title: 'Enable standard validation (typecheck + tests)',
        reason: 'TS/JS repos benefit from fast type safety and regression checks.',
        confidence: 0.72,
      });
    }

    if (ctx.workflowsEnabled !== true) {
      recs.push({
        type: 'workflow',
        key: 'manual_workflow_mvp',
        title: 'Create your first workflow template',
        reason: 'Workflows improve retention by turning repeated tasks into reliable automation.',
        confidence: 0.65,
      });
    }

    const failures = ctx.recentFailures ?? [];
    if (failures.some((f) => f.kind.includes('rate_limit') || f.message.toLowerCase().includes('rate'))) {
      recs.push({
        type: 'plan_upgrade',
        key: 'upgrade_for_limits',
        title: 'Upgrade plan for higher limits',
        reason: 'Recent activity indicates you are hitting rate/usage limits.',
        confidence: 0.6,
        metadata: { suggestedTier: 'pro' },
      });
    }

    log.debug('recommendation.recommend', { count: recs.length, tenantId: ctx.tenantId });
    return recs;
  }
}

let _engine: RecommendationEngine | null = null;

export function getRecommendationEngine(): RecommendationEngine {
  if (!_engine) _engine = new RecommendationEngine();
  return _engine;
}

export function resetRecommendationEngine(): void {
  _engine = null;
}

