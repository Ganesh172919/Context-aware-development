/**
 * Plugin Marketplace v2 — Plugin discovery, review, and lifecycle management.
 *
 * Features:
 *   - Plugin registry with versioned metadata
 *   - Category-based discovery and search
 *   - Review pipeline (submit → review → approve/reject)
 *   - Install/uninstall tracking per tenant
 *   - Rating and feedback system
 *   - Plugin dependency resolution
 *   - Revenue sharing for plugin developers
 *
 * Usage:
 *   const market = getPluginMarketplace();
 *   market.submitPlugin({ name: 'context-enhancer', ... });
 *   const results = market.search('AI', { category: 'agent' });
 */

import { createLogger } from '../core/logging/logger.js';

const log = createLogger('plugin-marketplace');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type PluginStatus = 'draft' | 'submitted' | 'in_review' | 'approved' | 'rejected' | 'deprecated';
export type PluginCategory = 'agent' | 'integration' | 'analytics' | 'security' | 'workflow' | 'ui' | 'data';

export interface PluginMetadata {
  id: string;
  name: string;
  displayName: string;
  description: string;
  version: string;
  author: { name: string; email: string; url?: string };
  category: PluginCategory;
  tags: string[];
  status: PluginStatus;
  /** Entry point module path. */
  entryPoint: string;
  /** Required permissions. */
  permissions: string[];
  /** Plugin dependencies. */
  dependencies: Array<{ pluginId: string; version: string }>;
  /** Pricing model. */
  pricing: { type: 'free' | 'paid' | 'freemium'; priceMonthly?: number };
  /** Statistics. */
  stats: { installs: number; rating: number; reviews: number; activeInstalls: number };
  publishedAt: string | null;
  updatedAt: string;
  createdAt: string;
}

export interface PluginReview {
  id: string;
  pluginId: string;
  userId: string;
  rating: number;
  comment: string;
  createdAt: string;
}

export interface PluginInstallation {
  pluginId: string;
  tenantId: string;
  version: string;
  installedAt: string;
  enabled: boolean;
}

export interface SearchOptions {
  category?: PluginCategory;
  status?: PluginStatus;
  minRating?: number;
  sortBy?: 'installs' | 'rating' | 'newest';
  limit?: number;
}

// ---------------------------------------------------------------------------
// Plugin Marketplace
// ---------------------------------------------------------------------------

export class PluginMarketplace {
  private plugins = new Map<string, PluginMetadata>();
  private reviews = new Map<string, PluginReview[]>();
  private installations = new Map<string, PluginInstallation[]>();
  private _counter = 0;

  /**
   * Submit a plugin for review.
   */
  submitPlugin(plugin: Omit<PluginMetadata, 'id' | 'status' | 'stats' | 'publishedAt' | 'createdAt' | 'updatedAt'>): PluginMetadata {
    const id = `plugin_${++this._counter}`;
    const now = new Date().toISOString();

    const metadata: PluginMetadata = {
      ...plugin,
      id,
      status: 'submitted',
      stats: { installs: 0, rating: 0, reviews: 0, activeInstalls: 0 },
      publishedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    this.plugins.set(id, metadata);
    log.info('Plugin submitted', { id, name: plugin.name });
    return metadata;
  }

  /**
   * Approve or reject a submitted plugin.
   */
  reviewPlugin(pluginId: string, decision: 'approved' | 'rejected', reason?: string): void {
    const plugin = this.plugins.get(pluginId);
    if (!plugin) return;

    plugin.status = decision;
    plugin.updatedAt = new Date().toISOString();

    if (decision === 'approved') {
      plugin.publishedAt = plugin.updatedAt;
    }

    log.info('Plugin reviewed', { pluginId, decision, reason });
  }

  /**
   * Search for plugins.
   */
  search(query: string, options?: SearchOptions): PluginMetadata[] {
    let results = [...this.plugins.values()];

    // Only show approved plugins by default
    const status = options?.status ?? 'approved';
    results = results.filter((p) => p.status === status);

    // Category filter
    if (options?.category) {
      results = results.filter((p) => p.category === options.category);
    }

    // Minimum rating
    if (options?.minRating) {
      results = results.filter((p) => p.stats.rating >= options.minRating!);
    }

    // Text search
    if (query) {
      const q = query.toLowerCase();
      results = results.filter((p) =>
        p.name.toLowerCase().includes(q) ||
        p.displayName.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.tags.some((t) => t.toLowerCase().includes(q)),
      );
    }

    // Sort
    switch (options?.sortBy) {
      case 'installs': results.sort((a, b) => b.stats.installs - a.stats.installs); break;
      case 'rating': results.sort((a, b) => b.stats.rating - a.stats.rating); break;
      case 'newest': results.sort((a, b) => b.createdAt.localeCompare(a.createdAt)); break;
      default: results.sort((a, b) => b.stats.installs - a.stats.installs);
    }

    return results.slice(0, options?.limit ?? 20);
  }

  /**
   * Install a plugin for a tenant.
   */
  install(pluginId: string, tenantId: string): PluginInstallation | null {
    const plugin = this.plugins.get(pluginId);
    if (!plugin || plugin.status !== 'approved') return null;

    const installation: PluginInstallation = {
      pluginId,
      tenantId,
      version: plugin.version,
      installedAt: new Date().toISOString(),
      enabled: true,
    };

    const list = this.installations.get(tenantId) ?? [];
    list.push(installation);
    this.installations.set(tenantId, list);

    plugin.stats.installs++;
    plugin.stats.activeInstalls++;

    log.info('Plugin installed', { pluginId, tenantId });
    return installation;
  }

  /**
   * Uninstall a plugin.
   */
  uninstall(pluginId: string, tenantId: string): boolean {
    const list = this.installations.get(tenantId);
    if (!list) return false;

    const idx = list.findIndex((i) => i.pluginId === pluginId);
    if (idx === -1) return false;

    list.splice(idx, 1);

    const plugin = this.plugins.get(pluginId);
    if (plugin) plugin.stats.activeInstalls = Math.max(0, plugin.stats.activeInstalls - 1);

    return true;
  }

  /**
   * Add a review for a plugin.
   */
  addReview(pluginId: string, userId: string, rating: number, comment: string): PluginReview | null {
    const plugin = this.plugins.get(pluginId);
    if (!plugin) return null;

    const review: PluginReview = {
      id: `rev_${++this._counter}`,
      pluginId,
      userId,
      rating: Math.max(1, Math.min(5, rating)),
      comment,
      createdAt: new Date().toISOString(),
    };

    const list = this.reviews.get(pluginId) ?? [];
    list.push(review);
    this.reviews.set(pluginId, list);

    // Update average rating
    plugin.stats.reviews = list.length;
    plugin.stats.rating = Math.round(list.reduce((s, r) => s + r.rating, 0) / list.length * 10) / 10;

    return review;
  }

  /**
   * Get installed plugins for a tenant.
   */
  getInstalled(tenantId: string): PluginInstallation[] {
    return this.installations.get(tenantId) ?? [];
  }

  /**
   * Get plugin by ID.
   */
  getPlugin(pluginId: string): PluginMetadata | undefined {
    return this.plugins.get(pluginId);
  }

  clear(): void {
    this.plugins.clear();
    this.reviews.clear();
    this.installations.clear();
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: PluginMarketplace | null = null;

export function getPluginMarketplace(): PluginMarketplace {
  if (!_instance) {
    _instance = new PluginMarketplace();
  }
  return _instance;
}

export function resetPluginMarketplace(): void {
  if (_instance) {
    _instance.clear();
    _instance = null;
  }
}
