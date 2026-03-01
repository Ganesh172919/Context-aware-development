import { createLogger } from '../core/logging/logger.js';
import { getViralLoopEngine, type GrowthMetrics } from './viralLoopEngine.js';

const log = createLogger('growth-engine');

export interface GrowthSnapshot {
  metrics: GrowthMetrics;
  computedAt: string;
}

export class GrowthEngine {
  snapshot(): GrowthSnapshot {
    const metrics = getViralLoopEngine().getGrowthMetrics();
    const snap: GrowthSnapshot = { metrics, computedAt: new Date().toISOString() };
    log.debug('growth.snapshot', { totalUsers: metrics.totalUsers, activeUsers7d: metrics.activeUsers7d });
    return snap;
  }
}

let _engine: GrowthEngine | null = null;

export function getGrowthEngine(): GrowthEngine {
  if (!_engine) _engine = new GrowthEngine();
  return _engine;
}

export function resetGrowthEngine(): void {
  _engine = null;
}

