/**
 * Developer Portal — Documentation, API references, and growth tools.
 *
 * Unifies developer-facing resources:
 *   - API documentation registry
 *   - Interactive API explorer data
 *   - Developer onboarding / getting-started guides
 *   - Feature usage analytics
 *   - In-product recommendation engine
 *   - API ecosystem growth metrics
 *
 * Usage:
 *   const portal = getDeveloperPortal();
 *   portal.registerGuide({ slug: 'quickstart', ... });
 *   portal.trackFeatureUsage(userId, 'agent-run');
 *   const rec = portal.getRecommendations(userId);
 */

import { createLogger } from '../core/logging/logger.js';

const log = createLogger('developer-portal');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface APIDocEntry {
  path: string;
  method: string;
  summary: string;
  description: string;
  tags: string[];
  authenticated: boolean;
  deprecated: boolean;
  since: string;
}

export interface Guide {
  slug: string;
  title: string;
  category: 'quickstart' | 'tutorial' | 'howto' | 'reference' | 'changelog';
  content: string;
  order: number;
  tags: string[];
  updatedAt: string;
}

export interface FeatureUsageRecord {
  userId: string;
  feature: string;
  count: number;
  lastUsedAt: string;
}

export interface Recommendation {
  feature: string;
  reason: string;
  priority: number;
  docUrl?: string;
}

export interface GrowthMetrics {
  totalDevelopers: number;
  activeDevelopers30d: number;
  apiCallsLast30d: number;
  topEndpoints: Array<{ path: string; calls: number }>;
  topFeatures: Array<{ feature: string; uniqueUsers: number }>;
  conversionRate: number;
  avgTimeToFirstCall: number;
}

// ---------------------------------------------------------------------------
// Developer Portal
// ---------------------------------------------------------------------------

export class DeveloperPortal {
  private docs = new Map<string, APIDocEntry>();
  private guides = new Map<string, Guide>();
  private featureUsage = new Map<string, FeatureUsageRecord[]>();
  private developerSignups: Array<{ userId: string; signedUpAt: string; firstCallAt: string | null }> = [];

  /**
   * Register an API documentation entry.
   */
  registerDoc(doc: APIDocEntry): void {
    const key = `${doc.method}:${doc.path}`;
    this.docs.set(key, doc);
  }

  /**
   * Register a guide/tutorial.
   */
  registerGuide(guide: Guide): void {
    this.guides.set(guide.slug, guide);
  }

  /**
   * Get all docs, optionally filtered.
   */
  getDocs(filter?: { tag?: string; deprecated?: boolean }): APIDocEntry[] {
    let results = [...this.docs.values()];
    if (filter?.tag) results = results.filter((d) => d.tags.includes(filter.tag!));
    if (filter?.deprecated !== undefined) results = results.filter((d) => d.deprecated === filter.deprecated);
    return results;
  }

  /**
   * Get guides by category.
   */
  getGuides(category?: Guide['category']): Guide[] {
    let results = [...this.guides.values()];
    if (category) results = results.filter((g) => g.category === category);
    return results.sort((a, b) => a.order - b.order);
  }

  /**
   * Track feature usage for a developer.
   */
  trackFeatureUsage(userId: string, feature: string): void {
    const records = this.featureUsage.get(userId) ?? [];
    const existing = records.find((r) => r.feature === feature);

    if (existing) {
      existing.count++;
      existing.lastUsedAt = new Date().toISOString();
    } else {
      records.push({ userId, feature, count: 1, lastUsedAt: new Date().toISOString() });
    }

    this.featureUsage.set(userId, records);
  }

  /**
   * Record a developer signup.
   */
  recordSignup(userId: string): void {
    this.developerSignups.push({ userId, signedUpAt: new Date().toISOString(), firstCallAt: null });
  }

  /**
   * Record a developer's first API call.
   */
  recordFirstCall(userId: string): void {
    const signup = this.developerSignups.find((s) => s.userId === userId && !s.firstCallAt);
    if (signup) signup.firstCallAt = new Date().toISOString();
  }

  /**
   * Get personalized recommendations based on usage.
   */
  getRecommendations(userId: string): Recommendation[] {
    const userRecords = this.featureUsage.get(userId) ?? [];
    const usedFeatures = new Set(userRecords.map((r) => r.feature));
    const recommendations: Recommendation[] = [];

    // Recommend features that similar users use but this user hasn't
    const allFeatures = new Map<string, number>();
    for (const records of this.featureUsage.values()) {
      for (const record of records) {
        allFeatures.set(record.feature, (allFeatures.get(record.feature) ?? 0) + 1);
      }
    }

    for (const [feature, userCount] of allFeatures) {
      if (!usedFeatures.has(feature) && userCount >= 3) {
        recommendations.push({
          feature,
          reason: `Used by ${userCount} other developers`,
          priority: userCount,
        });
      }
    }

    // Recommend based on unused categories
    if (!usedFeatures.has('agent_run')) {
      recommendations.push({
        feature: 'agent_run',
        reason: 'AI Agent can automate your workflow',
        priority: 10,
        docUrl: '/docs/guides/agent-quickstart',
      });
    }

    if (!usedFeatures.has('plugin_install')) {
      recommendations.push({
        feature: 'plugin_install',
        reason: 'Extend functionality with plugins',
        priority: 7,
        docUrl: '/docs/guides/plugins',
      });
    }

    return recommendations.sort((a, b) => b.priority - a.priority).slice(0, 5);
  }

  /**
   * Get growth metrics.
   */
  getGrowthMetrics(): GrowthMetrics {
    const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;

    // Active developers
    const activeDevelopers = new Set<string>();
    let totalCalls = 0;
    const endpointCalls = new Map<string, number>();
    const featureUsers = new Map<string, Set<string>>();

    for (const [userId, records] of this.featureUsage) {
      for (const record of records) {
        if (new Date(record.lastUsedAt).getTime() > thirtyDaysAgo) {
          activeDevelopers.add(userId);
          totalCalls += record.count;
          endpointCalls.set(record.feature, (endpointCalls.get(record.feature) ?? 0) + record.count);

          if (!featureUsers.has(record.feature)) featureUsers.set(record.feature, new Set());
          featureUsers.get(record.feature)!.add(userId);
        }
      }
    }

    const topEndpoints = [...endpointCalls.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([path, calls]) => ({ path, calls }));

    const topFeatures = [...featureUsers.entries()]
      .sort((a, b) => b[1].size - a[1].size)
      .slice(0, 5)
      .map(([feature, users]) => ({ feature, uniqueUsers: users.size }));

    // Conversion rate
    const signupsWithCall = this.developerSignups.filter((s) => s.firstCallAt).length;
    const conversionRate = this.developerSignups.length > 0 ? signupsWithCall / this.developerSignups.length : 0;

    // Average time to first call
    let totalTimeMs = 0;
    let callCount = 0;
    for (const s of this.developerSignups) {
      if (s.firstCallAt) {
        totalTimeMs += new Date(s.firstCallAt).getTime() - new Date(s.signedUpAt).getTime();
        callCount++;
      }
    }
    const avgTimeToFirstCall = callCount > 0 ? totalTimeMs / callCount / 1000 / 60 : 0; // in minutes

    return {
      totalDevelopers: this.developerSignups.length,
      activeDevelopers30d: activeDevelopers.size,
      apiCallsLast30d: totalCalls,
      topEndpoints,
      topFeatures,
      conversionRate,
      avgTimeToFirstCall: Math.round(avgTimeToFirstCall),
    };
  }

  clear(): void {
    this.docs.clear();
    this.guides.clear();
    this.featureUsage.clear();
    this.developerSignups = [];
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: DeveloperPortal | null = null;

export function getDeveloperPortal(): DeveloperPortal {
  if (!_instance) {
    _instance = new DeveloperPortal();
  }
  return _instance;
}

export function resetDeveloperPortal(): void {
  if (_instance) {
    _instance.clear();
    _instance = null;
  }
}
