/**
 * Multi-Region Deployment — Region-aware routing and data replication.
 *
 * Manages multi-region infrastructure:
 *   - Region registry with health status
 *   - Latency-based routing
 *   - Active-passive and active-active topologies
 *   - Cross-region data replication tracking
 *   - Region failover orchestration
 *   - Geo-aware request routing
 *
 * Usage:
 *   const multiRegion = getMultiRegionManager();
 *   multiRegion.registerRegion({ id: 'us-east-1', primary: true });
 *   const best = multiRegion.resolveRegion(userLatitude, userLongitude);
 */

import { createLogger } from '../core/logging/logger.js';

const log = createLogger('multi-region');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type RegionStatus = 'healthy' | 'active' | 'degraded' | 'down' | 'draining';
export type ReplicationMode = 'sync' | 'async' | 'none';
export type Topology = 'active-passive' | 'active-active';

export interface Region {
  id: string;
  name: string;
  location: { lat: number; lng: number };
  primary: boolean;
  status: RegionStatus;
  endpoint: string;
  /** Data replication mode to this region. */
  replicationMode: ReplicationMode;
  /** Replication lag in ms (for async). */
  replicationLagMs: number;
  /** Weight for weighted routing (0-100). */
  weight: number;
  /** Region-specific configuration overrides. */
  config: Record<string, unknown>;
  lastHealthCheck: string | null;
}

export interface RouteDecision {
  region: Region;
  reason: string;
  latencyEstimateMs: number;
}

export interface ReplicationStatus {
  sourceRegion: string;
  targetRegion: string;
  mode: ReplicationMode;
  lagMs: number;
  lastSync: string | null;
  healthy: boolean;
}

export interface FailoverEvent {
  fromRegion: string;
  toRegion: string;
  reason: string;
  timestamp: string;
  automatic: boolean;
}

// ---------------------------------------------------------------------------
// Multi-Region Manager
// ---------------------------------------------------------------------------

export class MultiRegionManager {
  private regions = new Map<string, Region>();
  private topology: Topology = 'active-passive';
  private failoverHistory: FailoverEvent[] = [];

  /**
   * Set the deployment topology.
   */
  setTopology(topology: Topology): void {
    this.topology = topology;
    log.info('Topology set', { topology });
  }

  /**
   * Register a region.
   */
  registerRegion(region: Region): void {
    this.regions.set(region.id, region);
    log.info('Region registered', { id: region.id, name: region.name, primary: region.primary });
  }

  /**
   * Update region status.
   */
  updateRegionStatus(regionId: string, status: RegionStatus): void {
    const region = this.regions.get(regionId);
    if (!region) return;

    const prev = region.status;
    region.status = status;
    region.lastHealthCheck = new Date().toISOString();

    if (prev !== status) {
      log.warn('Region status changed', { regionId, from: prev, to: status });

      // Auto-failover if primary goes down
      if (region.primary && status === 'down') {
        this.failover(regionId, 'Primary region down');
      }
    }
  }

  /**
   * Resolve the best region for a request based on geo-location.
   */
  resolveRegion(lat?: number, lng?: number): RouteDecision | null {
    const healthy = [...this.regions.values()].filter((r) => r.status === 'healthy' || r.status === 'active');
    if (healthy.length === 0) {
      const degraded = [...this.regions.values()].filter((r) => r.status === 'degraded');
      if (degraded.length === 0) return null;
      return { region: degraded[0]!, reason: 'All regions degraded — using best available', latencyEstimateMs: 200 };
    }

    // If no geo info, use primary or highest weight
    if (lat === undefined || lng === undefined) {
      const primary = healthy.find((r) => r.primary);
      if (primary) return { region: primary, reason: 'Primary region (no geo info)', latencyEstimateMs: 50 };
      const best = healthy.sort((a, b) => b.weight - a.weight)[0]!;
      return { region: best, reason: 'Highest weight region', latencyEstimateMs: 100 };
    }

    // Geo-based: find closest region
    let closest: Region | null = null;
    let minDist = Infinity;

    for (const region of healthy) {
      const dist = this.haversineDistance(lat, lng, region.location.lat, region.location.lng);
      if (dist < minDist) {
        minDist = dist;
        closest = region;
      }
    }

    if (!closest) return null;

    // Rough latency estimate: ~0.01ms per km (speed of light in fiber)
    const latencyEstimate = Math.round(minDist * 0.01);

    return {
      region: closest,
      reason: `Closest region (${Math.round(minDist)}km)`,
      latencyEstimateMs: latencyEstimate,
    };
  }

  /**
   * Initiate failover from one region to another.
   */
  failover(fromRegionId: string, reason: string): Region | null {
    const from = this.regions.get(fromRegionId);
    if (!from) return null;

    // Find best failover target
    const candidates = [...this.regions.values()]
      .filter((r) =>
        r.id !== fromRegionId && (r.status === 'healthy' || r.status === 'active' || r.status === 'degraded'),
      )
      .sort((a, b) => b.weight - a.weight);

    if (candidates.length === 0) {
      log.error('No healthy regions available for failover', { fromRegionId });
      return null;
    }

    const target = candidates[0]!;

    // Promote target to primary
    from.primary = false;
    from.status = 'draining';
    target.primary = true;

    const event: FailoverEvent = {
      fromRegion: fromRegionId,
      toRegion: target.id,
      reason,
      timestamp: new Date().toISOString(),
      automatic: true,
    };
    this.failoverHistory.push(event);

    log.warn('Failover initiated', {
      fromRegion: event.fromRegion,
      toRegion: event.toRegion,
      reason: event.reason,
      timestamp: event.timestamp,
      automatic: event.automatic,
    });
    return target;
  }

  /**
   * Get replication status across all region pairs.
   */
  getReplicationStatus(): ReplicationStatus[] {
    const primary = [...this.regions.values()].find((r) => r.primary);
    if (!primary) return [];

    return [...this.regions.values()]
      .filter((r) => !r.primary)
      .map((r) => ({
        sourceRegion: primary.id,
        targetRegion: r.id,
        mode: r.replicationMode,
        lagMs: r.replicationLagMs,
        lastSync: r.lastHealthCheck,
        healthy: r.replicationLagMs < 5000,
      }));
  }

  /**
   * Get all regions.
   */
  listRegions(): Region[] {
    return [...this.regions.values()];
  }

  /**
   * Get primary region.
   */
  getPrimary(): Region | undefined {
    return [...this.regions.values()].find((r) => r.primary);
  }

  /**
   * Get failover history.
   */
  getFailoverHistory(): FailoverEvent[] {
    return [...this.failoverHistory];
  }

  clear(): void {
    this.regions.clear();
    this.failoverHistory = [];
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  private haversineDistance(lat1: number, lng1: number, lat2: number, lng2: number): number {
    const R = 6371; // Earth radius in km
    const dLat = this.toRad(lat2 - lat1);
    const dLng = this.toRad(lng2 - lng1);
    const a = Math.sin(dLat / 2) ** 2 +
      Math.cos(this.toRad(lat1)) * Math.cos(this.toRad(lat2)) * Math.sin(dLng / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  private toRad(deg: number): number {
    return deg * (Math.PI / 180);
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: MultiRegionManager | null = null;

export function getMultiRegionManager(): MultiRegionManager {
  if (!_instance) {
    _instance = new MultiRegionManager();
  }
  return _instance;
}

export function resetMultiRegionManager(): void {
  if (_instance) {
    _instance.clear();
    _instance = null;
  }
}
