/**
 * Cache Manager — Multi-layer caching with TTL, LRU eviction, and namespacing.
 *
 * Architecture:
 *   Layer 1 (L1) — In-memory LRU cache for hot data (sub-ms access)
 *   Layer 2 (L2) — File-backed persistent cache (survives restarts)
 *
 * Features:
 *   - Configurable TTL per entry or per namespace
 *   - LRU eviction when capacity is reached
 *   - Cache-aside pattern support (getOrSet)
 *   - Namespace isolation (e.g., 'context', 'agent', 'retrieval')
 *   - Cache statistics & hit-rate metrics
 *   - Bulk invalidation by namespace or tag
 *   - Serializable entries for L2 persistence
 *
 * Usage:
 *   const cache = getCacheManager();
 *   await cache.set('context', 'proj:abc', contextData, { ttlMs: 60_000 });
 *   const data = await cache.get<ContextData>('context', 'proj:abc');
 *   const data = await cache.getOrSet('context', 'proj:abc', () => loadContext('abc'));
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { createLogger } from '../core/logging/logger.js';

const log = createLogger('cache-manager');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface CacheEntry<T = unknown> {
  value: T;
  createdAt: number;
  expiresAt: number | null;
  accessedAt: number;
  accessCount: number;
  tags: string[];
  sizeBytes: number;
}

export interface CacheSetOptions {
  /** Time-to-live in ms. Null = no expiry. */
  ttlMs?: number | null;
  /** Tags for bulk invalidation. */
  tags?: string[];
}

export interface CacheStats {
  hits: number;
  misses: number;
  sets: number;
  evictions: number;
  invalidations: number;
  hitRate: number;
  entryCount: number;
  totalSizeBytes: number;
}

export interface CacheManagerConfig {
  /** Maximum number of entries per namespace. Default: 10_000. */
  maxEntriesPerNamespace?: number;
  /** Default TTL in ms for entries without explicit TTL. Default: 300_000 (5 min). */
  defaultTtlMs?: number;
  /** Enable L2 file-backed persistence. Default: false. */
  enableL2?: boolean;
  /** Directory for L2 persistence. Default: '.cad/cache'. */
  l2Directory?: string;
  /** Maximum total size in bytes for L2 cache. Default: 100MB. */
  l2MaxSizeBytes?: number;
}

// ---------------------------------------------------------------------------
// L1: In-memory LRU Cache
// ---------------------------------------------------------------------------

class LRUCache<T = unknown> {
  private entries = new Map<string, CacheEntry<T>>();
  private readonly maxEntries: number;

  // Stats
  private _hits = 0;
  private _misses = 0;
  private _sets = 0;
  private _evictions = 0;
  private _invalidations = 0;

  constructor(maxEntries: number) {
    this.maxEntries = maxEntries;
  }

  get(key: string): CacheEntry<T> | null {
    const entry = this.entries.get(key);
    if (!entry) {
      this._misses++;
      return null;
    }

    // Check expiration
    if (entry.expiresAt !== null && Date.now() > entry.expiresAt) {
      this.entries.delete(key);
      this._misses++;
      return null;
    }

    // Update access metadata & move to end (most recently used)
    entry.accessedAt = Date.now();
    entry.accessCount++;
    this.entries.delete(key);
    this.entries.set(key, entry);

    this._hits++;
    return entry;
  }

  set(key: string, value: T, options?: CacheSetOptions & { defaultTtlMs?: number }): void {
    // Evict LRU if at capacity
    if (this.entries.size >= this.maxEntries && !this.entries.has(key)) {
      const firstKey = this.entries.keys().next().value;
      if (firstKey !== undefined) {
        this.entries.delete(firstKey);
        this._evictions++;
      }
    }

    const now = Date.now();
    const ttlMs = options?.ttlMs ?? options?.defaultTtlMs ?? null;

    const entry: CacheEntry<T> = {
      value,
      createdAt: now,
      expiresAt: ttlMs !== null ? now + ttlMs : null,
      accessedAt: now,
      accessCount: 0,
      tags: options?.tags ?? [],
      sizeBytes: estimateSize(value),
    };

    // Delete first to move to end of Map iteration order
    this.entries.delete(key);
    this.entries.set(key, entry);
    this._sets++;
  }

  delete(key: string): boolean {
    const deleted = this.entries.delete(key);
    if (deleted) this._invalidations++;
    return deleted;
  }

  invalidateByTag(tag: string): number {
    let count = 0;
    for (const [key, entry] of this.entries) {
      if (entry.tags.includes(tag)) {
        this.entries.delete(key);
        count++;
      }
    }
    this._invalidations += count;
    return count;
  }

  clear(): void {
    const count = this.entries.size;
    this.entries.clear();
    this._invalidations += count;
  }

  prune(): number {
    const now = Date.now();
    let pruned = 0;
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt !== null && now > entry.expiresAt) {
        this.entries.delete(key);
        pruned++;
      }
    }
    return pruned;
  }

  size(): number {
    return this.entries.size;
  }

  totalSizeBytes(): number {
    let total = 0;
    for (const entry of this.entries.values()) {
      total += entry.sizeBytes;
    }
    return total;
  }

  stats(): CacheStats {
    const total = this._hits + this._misses;
    return {
      hits: this._hits,
      misses: this._misses,
      sets: this._sets,
      evictions: this._evictions,
      invalidations: this._invalidations,
      hitRate: total > 0 ? this._hits / total : 0,
      entryCount: this.entries.size,
      totalSizeBytes: this.totalSizeBytes(),
    };
  }

  keys(): string[] {
    return [...this.entries.keys()];
  }

  resetStats(): void {
    this._hits = 0;
    this._misses = 0;
    this._sets = 0;
    this._evictions = 0;
    this._invalidations = 0;
  }
}

// ---------------------------------------------------------------------------
// Size estimation
// ---------------------------------------------------------------------------

function estimateSize(value: unknown): number {
  if (value === null || value === undefined) return 8;
  if (typeof value === 'string') return value.length * 2;
  if (typeof value === 'number' || typeof value === 'boolean') return 8;
  try {
    return JSON.stringify(value).length * 2;
  } catch {
    return 256;
  }
}

// ---------------------------------------------------------------------------
// Cache Manager
// ---------------------------------------------------------------------------

const DEFAULT_CONFIG: Required<CacheManagerConfig> = {
  maxEntriesPerNamespace: 10_000,
  defaultTtlMs: 300_000,
  enableL2: false,
  l2Directory: '.cad/cache',
  l2MaxSizeBytes: 100 * 1024 * 1024,
};

export class CacheManager {
  private namespaces = new Map<string, LRUCache>();
  private readonly config: Required<CacheManagerConfig>;
  private pruneTimer: ReturnType<typeof setInterval> | null = null;

  constructor(config?: CacheManagerConfig) {
    this.config = {
      maxEntriesPerNamespace: config?.maxEntriesPerNamespace ?? DEFAULT_CONFIG.maxEntriesPerNamespace,
      defaultTtlMs: config?.defaultTtlMs ?? DEFAULT_CONFIG.defaultTtlMs,
      enableL2: config?.enableL2 ?? DEFAULT_CONFIG.enableL2,
      l2Directory: config?.l2Directory ?? DEFAULT_CONFIG.l2Directory,
      l2MaxSizeBytes: config?.l2MaxSizeBytes ?? DEFAULT_CONFIG.l2MaxSizeBytes,
    };

    // Auto-prune expired entries every 60 seconds
    this.pruneTimer = setInterval(() => this.pruneAll(), 60_000);
    if (this.pruneTimer.unref) this.pruneTimer.unref();

    log.debug('Cache manager initialized', { config: this.config });
  }

  // -------------------------------------------------------------------------
  // Core operations
  // -------------------------------------------------------------------------

  /**
   * Get a cached value by namespace and key.
   */
  async get<T>(namespace: string, key: string): Promise<T | null> {
    const cache = this.getNamespace(namespace);
    const entry = cache.get(key);

    if (entry) {
      return entry.value as T;
    }

    // L2 fallback
    if (this.config.enableL2) {
      const l2Value = await this.l2Get<T>(namespace, key);
      if (l2Value !== null) {
        // Promote to L1
        cache.set(key, l2Value, { defaultTtlMs: this.config.defaultTtlMs });
        return l2Value;
      }
    }

    return null;
  }

  /**
   * Set a cached value.
   */
  async set<T>(namespace: string, key: string, value: T, options?: CacheSetOptions): Promise<void> {
    const cache = this.getNamespace(namespace);
    cache.set(key, value, { ...options, defaultTtlMs: this.config.defaultTtlMs });

    // Write-through to L2
    if (this.config.enableL2) {
      await this.l2Set(namespace, key, value);
    }
  }

  /**
   * Get a value or compute and cache it if missing.
   * This is the cache-aside pattern.
   */
  async getOrSet<T>(
    namespace: string,
    key: string,
    factory: () => T | Promise<T>,
    options?: CacheSetOptions,
  ): Promise<T> {
    const existing = await this.get<T>(namespace, key);
    if (existing !== null) {
      return existing;
    }

    const value = await factory();
    await this.set(namespace, key, value, options);
    return value;
  }

  /**
   * Delete a specific entry.
   */
  async delete(namespace: string, key: string): Promise<boolean> {
    const cache = this.getNamespace(namespace);
    const deleted = cache.delete(key);

    if (this.config.enableL2) {
      await this.l2Delete(namespace, key);
    }

    return deleted;
  }

  /**
   * Invalidate all entries in a namespace.
   */
  async invalidateNamespace(namespace: string): Promise<void> {
    const cache = this.namespaces.get(namespace);
    if (cache) {
      cache.clear();
    }

    if (this.config.enableL2) {
      await this.l2ClearNamespace(namespace);
    }

    log.debug('Namespace invalidated', { namespace });
  }

  /**
   * Invalidate all entries matching a tag across all namespaces.
   */
  async invalidateByTag(tag: string): Promise<number> {
    let total = 0;
    for (const cache of this.namespaces.values()) {
      total += cache.invalidateByTag(tag);
    }
    log.debug('Entries invalidated by tag', { tag, count: total });
    return total;
  }

  // -------------------------------------------------------------------------
  // Metrics & diagnostics
  // -------------------------------------------------------------------------

  /**
   * Get cache statistics for a namespace.
   */
  getStats(namespace: string): CacheStats {
    return this.getNamespace(namespace).stats();
  }

  /**
   * Get aggregate cache statistics across all namespaces.
   */
  getAllStats(): Record<string, CacheStats> {
    const result: Record<string, CacheStats> = {};
    for (const [ns, cache] of this.namespaces) {
      result[ns] = cache.stats();
    }
    return result;
  }

  /**
   * Get the list of registered namespaces.
   */
  getNamespaces(): string[] {
    return [...this.namespaces.keys()];
  }

  // -------------------------------------------------------------------------
  // Lifecycle
  // -------------------------------------------------------------------------

  /**
   * Prune expired entries across all namespaces.
   */
  pruneAll(): number {
    let total = 0;
    for (const cache of this.namespaces.values()) {
      total += cache.prune();
    }
    if (total > 0) {
      log.debug('Pruned expired entries', { count: total });
    }
    return total;
  }

  /**
   * Clear all caches and stop background tasks.
   */
  async dispose(): Promise<void> {
    if (this.pruneTimer) {
      clearInterval(this.pruneTimer);
      this.pruneTimer = null;
    }

    for (const cache of this.namespaces.values()) {
      cache.clear();
    }
    this.namespaces.clear();

    log.info('Cache manager disposed');
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  private getNamespace(namespace: string): LRUCache {
    let cache = this.namespaces.get(namespace);
    if (!cache) {
      cache = new LRUCache(this.config.maxEntriesPerNamespace);
      this.namespaces.set(namespace, cache);
    }
    return cache;
  }

  // -------------------------------------------------------------------------
  // L2: File-backed persistence
  // -------------------------------------------------------------------------

  private l2Path(namespace: string, key: string): string {
    const safe = key.replace(/[^a-zA-Z0-9._-]/g, '_');
    return path.join(this.config.l2Directory, namespace, `${safe}.json`);
  }

  private async l2Get<T>(namespace: string, key: string): Promise<T | null> {
    try {
      const filePath = this.l2Path(namespace, key);
      const raw = await fs.readFile(filePath, 'utf-8');
      const entry = JSON.parse(raw) as { value: T; expiresAt: number | null };

      // Check expiration
      if (entry.expiresAt !== null && Date.now() > entry.expiresAt) {
        await fs.unlink(filePath).catch(() => {});
        return null;
      }

      return entry.value;
    } catch {
      return null;
    }
  }

  private async l2Set<T>(namespace: string, key: string, value: T): Promise<void> {
    try {
      const filePath = this.l2Path(namespace, key);
      const dir = path.dirname(filePath);
      await fs.mkdir(dir, { recursive: true });
      const data = JSON.stringify({
        value,
        expiresAt: Date.now() + this.config.defaultTtlMs,
        createdAt: Date.now(),
      });
      await fs.writeFile(filePath, data, 'utf-8');
    } catch (err) {
      log.debug('L2 cache write failed', {
        namespace,
        key,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private async l2Delete(namespace: string, key: string): Promise<void> {
    try {
      await fs.unlink(this.l2Path(namespace, key));
    } catch {
      // File may not exist — that's fine
    }
  }

  private async l2ClearNamespace(namespace: string): Promise<void> {
    try {
      const dir = path.join(this.config.l2Directory, namespace);
      await fs.rm(dir, { recursive: true, force: true });
    } catch {
      // Directory may not exist
    }
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: CacheManager | null = null;

export function getCacheManager(config?: CacheManagerConfig): CacheManager {
  if (!_instance) {
    _instance = new CacheManager(config);
  }
  return _instance;
}

export function resetCacheManager(): void {
  if (_instance) {
    void _instance.dispose();
    _instance = null;
  }
}
