/**
 * Multi-Region Failover Manager — Intelligent cross-region traffic management.
 *
 * Health-based routing, automatic failover, latency-based selection,
 * region capacity management, and disaster recovery orchestration.
 */

export type RegionStatus = 'healthy' | 'degraded' | 'unhealthy' | 'draining' | 'offline';

export interface Region {
  readonly id: string;
  readonly name: string;
  readonly location: string;
  readonly endpoint: string;
  status: RegionStatus;
  readonly isPrimary: boolean;
  capacity: number; // 0-100
  currentLoad: number; // 0-100
  latencyMs: number;
  lastHealthCheck: string;
  consecutiveFailures: number;
  readonly weight: number; // routing weight
}

export interface FailoverEvent {
  readonly id: string;
  readonly fromRegion: string;
  readonly toRegion: string;
  readonly reason: string;
  readonly timestamp: string;
  readonly durationMs: number;
  readonly trafficMoved: number; // percentage
  readonly automatic: boolean;
}

export interface RoutingDecision {
  readonly selectedRegion: string;
  readonly reason: string;
  readonly latencyMs: number;
  readonly alternatives: string[];
  readonly confidence: number;
}

export interface RegionAnalytics {
  totalRegions: number;
  healthyRegions: number;
  totalFailovers: number;
  avgFailoverTimeMs: number;
  uptimePercentage: number;
  trafficDistribution: Record<string, number>;
  recentFailovers: FailoverEvent[];
}

export class MultiRegionFailoverManager {
  private readonly regions: Map<string, Region> = new Map();
  private readonly failoverHistory: FailoverEvent[] = [];
  private readonly healthCheckIntervalMs: number;
  private readonly failoverThreshold: number;
  private readonly trafficCounts: Map<string, number> = new Map();

  constructor(healthCheckIntervalMs = 10_000, failoverThreshold = 3) {
    this.healthCheckIntervalMs = healthCheckIntervalMs;
    this.failoverThreshold = failoverThreshold;
  }

  registerRegion(config: Omit<Region, 'status' | 'currentLoad' | 'latencyMs' | 'lastHealthCheck' | 'consecutiveFailures'>): Region {
    const region: Region = {
      ...config, status: 'healthy', currentLoad: 0, latencyMs: 0,
      lastHealthCheck: new Date().toISOString(), consecutiveFailures: 0,
    };
    this.regions.set(region.id, region);
    this.trafficCounts.set(region.id, 0);
    return region;
  }

  route(options?: { clientRegion?: string; preferredRegion?: string }): RoutingDecision {
    const healthy = [...this.regions.values()].filter(
      (r) => r.status === 'healthy' || r.status === 'degraded',
    );

    if (healthy.length === 0) {
      throw new Error('No healthy regions available — all regions are offline');
    }

    // Priority 1: Preferred region if healthy
    if (options?.preferredRegion) {
      const preferred = healthy.find((r) => r.id === options.preferredRegion);
      if (preferred && preferred.status === 'healthy' && preferred.currentLoad < 90) {
        this.recordTraffic(preferred.id);
        return {
          selectedRegion: preferred.id, reason: 'preferred_region',
          latencyMs: preferred.latencyMs,
          alternatives: healthy.filter((r) => r.id !== preferred.id).map((r) => r.id),
          confidence: 0.95,
        };
      }
    }

    // Priority 2: Closest healthy region with capacity
    const available = healthy
      .filter((r) => r.currentLoad < 95)
      .sort((a, b) => {
        // Weight by latency + load + weight
        const scoreA = a.latencyMs * 0.5 + a.currentLoad * 0.3 - a.weight * 10;
        const scoreB = b.latencyMs * 0.5 + b.currentLoad * 0.3 - b.weight * 10;
        return scoreA - scoreB;
      });

    const selected = available[0] ?? healthy[0]!;
    this.recordTraffic(selected.id);

    return {
      selectedRegion: selected.id,
      reason: selected.isPrimary ? 'primary_region' : 'best_available',
      latencyMs: selected.latencyMs,
      alternatives: available.filter((r) => r.id !== selected.id).slice(0, 3).map((r) => r.id),
      confidence: selected.status === 'healthy' ? 0.9 : 0.7,
    };
  }

  async performHealthCheck(regionId: string): Promise<boolean> {
    const region = this.regions.get(regionId);
    if (!region) return false;

    const start = Date.now();
    try {
      // Simulate health check (production: HTTP ping to region endpoint)
      const healthy = Math.random() > 0.05; // 95% success rate
      region.latencyMs = Date.now() - start + Math.random() * 50;
      region.lastHealthCheck = new Date().toISOString();

      if (healthy) {
        region.consecutiveFailures = 0;
        if (region.status === 'unhealthy' || region.status === 'draining') {
          region.status = 'healthy';
        }
        return true;
      } else {
        region.consecutiveFailures++;
        if (region.consecutiveFailures >= this.failoverThreshold) {
          await this.initiateFailover(regionId, 'health_check_failures');
        } else if (region.consecutiveFailures >= 2) {
          region.status = 'degraded';
        }
        return false;
      }
    } catch {
      region.consecutiveFailures++;
      if (region.consecutiveFailures >= this.failoverThreshold) {
        await this.initiateFailover(regionId, 'health_check_timeout');
      }
      return false;
    }
  }

  async initiateFailover(fromRegionId: string, reason: string): Promise<FailoverEvent | null> {
    const fromRegion = this.regions.get(fromRegionId);
    if (!fromRegion) return null;

    // Mark as draining
    fromRegion.status = 'draining';

    // Find best failover target
    const target = [...this.regions.values()]
      .filter((r) => r.id !== fromRegionId && (r.status === 'healthy' || r.status === 'degraded'))
      .sort((a, b) => a.latencyMs - b.latencyMs)[0];

    if (!target) {
      fromRegion.status = 'unhealthy';
      return null;
    }

    const startedAt = Date.now();
    const timestamp = new Date(startedAt).toISOString();

    const event: FailoverEvent = {
      id: `fo_${Date.now().toString(36)}`,
      fromRegion: fromRegionId,
      toRegion: target.id,
      reason,
      timestamp,
      trafficMoved: fromRegion.currentLoad,
      automatic: true,
      durationMs: 0,
    };

    // Transfer load
    target.currentLoad = Math.min(100, target.currentLoad + fromRegion.currentLoad);
    fromRegion.currentLoad = 0;
    fromRegion.status = 'unhealthy';

    const completedEvent: FailoverEvent = {
      ...event,
      durationMs: Date.now() - startedAt,
    };
    this.failoverHistory.push(completedEvent);

    return completedEvent;
  }

  updateRegionLoad(regionId: string, load: number): void {
    const region = this.regions.get(regionId);
    if (region) region.currentLoad = Math.min(100, Math.max(0, load));
  }

  setRegionOffline(regionId: string): void {
    const region = this.regions.get(regionId);
    if (region) region.status = 'offline';
  }

  setRegionOnline(regionId: string): void {
    const region = this.regions.get(regionId);
    if (region) {
      region.status = 'healthy';
      region.consecutiveFailures = 0;
    }
  }

  getRegion(id: string): Region | undefined { return this.regions.get(id); }

  listRegions(): Region[] { return [...this.regions.values()]; }

  getAnalytics(): RegionAnalytics {
    const regions = [...this.regions.values()];
    const healthy = regions.filter((r) => r.status === 'healthy').length;

    const totalTraffic = [...this.trafficCounts.values()].reduce((a, b) => a + b, 0);
    const distribution: Record<string, number> = {};
    for (const [id, count] of this.trafficCounts) {
      distribution[id] = totalTraffic > 0 ? count / totalTraffic : 0;
    }

    return {
      totalRegions: regions.length,
      healthyRegions: healthy,
      totalFailovers: this.failoverHistory.length,
      avgFailoverTimeMs: this.failoverHistory.length > 0
        ? this.failoverHistory.reduce((s, f) => s + f.durationMs, 0) / this.failoverHistory.length : 0,
      uptimePercentage: regions.length > 0 ? healthy / regions.length : 1,
      trafficDistribution: distribution,
      recentFailovers: this.failoverHistory.slice(-10),
    };
  }

  private recordTraffic(regionId: string): void {
    this.trafficCounts.set(regionId, (this.trafficCounts.get(regionId) ?? 0) + 1);
  }
}

let _manager: MultiRegionFailoverManager | null = null;
export function getMultiRegionFailoverManager(): MultiRegionFailoverManager {
  if (!_manager) _manager = new MultiRegionFailoverManager();
  return _manager;
}
