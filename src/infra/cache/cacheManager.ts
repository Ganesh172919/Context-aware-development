/**
 * Cache Manager — Unified multi-layer caching with TTL, namespacing, and
 * pluggable backends.
 *
 * Architecture:
 *   L1 (in-memory LRU) → L2 (optional Redis) → origin
 *
 * Features:
 *   - Namespace isolation for multi-tenant safety
 *   - TTL-based expiration with lazy cleanup
 *   - Prefix/tag-based invalidation
 *   - Hit/miss metrics tracking
 *   - Stale-while-revalidate pattern
 *   - Max size with LRU eviction
 *
 * Usage:
 *   const cache = getCacheManager();
 *   await cache.set('ctx:user:123', data, { ttlMs: 60_000 });
 *   const hit = await cache.get<MyType>('ctx:user:123');
 */

import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('cache-manager');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface CacheEntry<T = unknown> {
  value: T;
  createdAt: number;
  expiresAt: number | null; // null = no expiration
  tags: string[];
  accessCount: number;
  lastAccessedAt: number;
}

export interface CacheSetOptions {
  /** Time-to-live in milliseconds. Default: no expiration. */
  ttlMs?: number;
  /** Tags for group invalidation. */
  tags?: string[];
  /** Namespace prefix (auto-prepended to key). */
  namespace?: string;
}

export interface CacheGetOptions {
  /** Namespace prefix. */
  namespace?: string;
}

export interface CacheStats {
  hits: number;
  misses: number;
  sets: number;
  deletes: number;
  evictions: number;
  size: number;
  hitRate: number;
}

/** Backend adapter interface for L2 caching. */
export interface CacheBackend {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlMs?: number): Promise<void>;
  del(key: string): Promise<void>;
  keys(pattern: string): Promise<string[]>;
  flush(): Promise<void>;
}

// ---------------------------------------------------------------------------
// In-memory LRU Cache (L1)
// ---------------------------------------------------------------------------

export class MemoryCacheBackend implements CacheBackend {
  private store = new Map<string, { value: string; expiresAt: number | null }>();
  private accessOrder: string[] = [];
  private readonly maxSize: number;

  constructor(maxSize = 10_000) {
    this.maxSize = maxSize;
  }

  async get(key: string): Promise<string | null> {
    const entry = this.store.get(key);
    if (!entry) return null;

    // Check expiration
    if (entry.expiresAt !== null && Date.now() > entry.expiresAt) {
      this.store.delete(key);
      this.accessOrder = this.accessOrder.filter((k) => k !== key);
      return null;
    }

    // Move to end of access order (most recently used)
    this.accessOrder = this.accessOrder.filter((k) => k !== key);
    this.accessOrder.push(key);

    return entry.value;
  }

  async set(key: string, value: string, ttlMs?: number): Promise<void> {
    // Evict if at capacity
    while (this.store.size >= this.maxSize && !this.store.has(key)) {
      const oldest = this.accessOrder.shift();
      if (oldest) {
        this.store.delete(oldest);
      }
    }

    this.store.set(key, {
      value,
      expiresAt: ttlMs ? Date.now() + ttlMs : null,
    });

    this.accessOrder = this.accessOrder.filter((k) => k !== key);
    this.accessOrder.push(key);
  }

  async del(key: string): Promise<void> {
    this.store.delete(key);
    this.accessOrder = this.accessOrder.filter((k) => k !== key);
  }

  async keys(pattern: string): Promise<string[]> {
    const regex = new RegExp(
      '^' + pattern.replace(/\*/g, '.*').replace(/\?/g, '.') + '$',
    );
    return [...this.store.keys()].filter((k) => regex.test(k));
  }

  async flush(): Promise<void> {
    this.store.clear();
    this.accessOrder = [];
  }

  get size(): number {
    return this.store.size;
  }
}

// ---------------------------------------------------------------------------
// Cache Manager
// ---------------------------------------------------------------------------

export class CacheManager {
  private l1: MemoryCacheBackend;
  private l2: CacheBackend | null;
  private stats: CacheStats = {
    hits: 0,
    misses: 0,
    sets: 0,
    deletes: 0,
    evictions: 0,
    size: 0,
    hitRate: 0,
  };
  private tags = new Map<string, Set<string>>(); // tag → set of keys
  private cleanupTimer: ReturnType<typeof setInterval> | null = null;

  constructor(options?: {
    maxL1Size?: number;
    l2Backend?: CacheBackend;
    cleanupIntervalMs?: number;
  }) {
    this.l1 = new MemoryCacheBackend(options?.maxL1Size ?? 10_000);
    this.l2 = options?.l2Backend ?? null;

    // Periodic cleanup of expired entries
    const cleanupInterval = options?.cleanupIntervalMs ?? 60_000;
    this.cleanupTimer = setInterval(() => {
      void this.cleanup();
    }, cleanupInterval);

    // Prevent timer from keeping the process alive
    if (this.cleanupTimer.unref) {
      this.cleanupTimer.unref();
    }

    log.debug('CacheManager initialized', {
      l2Enabled: !!this.l2,
      cleanupIntervalMs: cleanupInterval,
    });
  }

  /**
   * Get a cached value by key.
   */
  async get<T = unknown>(key: string, options?: CacheGetOptions): Promise<T | null> {
    const fullKey = this.buildKey(key, options?.namespace);

    // Try L1
    const l1Result = await this.l1.get(fullKey);
    if (l1Result !== null) {
      this.stats.hits++;
      this.updateHitRate();
      return JSON.parse(l1Result) as T;
    }

    // Try L2
    if (this.l2) {
      const l2Result = await this.l2.get(fullKey);
      if (l2Result !== null) {
        // Promote to L1
        await this.l1.set(fullKey, l2Result);
        this.stats.hits++;
        this.updateHitRate();
        return JSON.parse(l2Result) as T;
      }
    }

    this.stats.misses++;
    this.updateHitRate();
    return null;
  }

  /**
   * Get a value, or compute and cache it if missing (cache-aside pattern).
   */
  async getOrSet<T>(
    key: string,
    factory: () => T | Promise<T>,
    options?: CacheSetOptions,
  ): Promise<T> {
    const existing = await this.get<T>(
      key,
      options?.namespace !== undefined ? { namespace: options.namespace } : undefined,
    );
    if (existing !== null) return existing;

    const value = await factory();
    await this.set(key, value, options);
    return value;
  }

  /**
   * Set a cache value.
   */
  async set<T>(key: string, value: T, options?: CacheSetOptions): Promise<void> {
    const fullKey = this.buildKey(key, options?.namespace);
    const serialized = JSON.stringify(value);

    await this.l1.set(fullKey, serialized, options?.ttlMs);

    if (this.l2) {
      await this.l2.set(fullKey, serialized, options?.ttlMs);
    }

    // Track tags
    if (options?.tags) {
      for (const tag of options.tags) {
        const tagKeys = this.tags.get(tag) ?? new Set();
        tagKeys.add(fullKey);
        this.tags.set(tag, tagKeys);
      }
    }

    this.stats.sets++;
    this.stats.size = this.l1.size;
  }

  /**
   * Delete a single cache entry.
   */
  async del(key: string, options?: { namespace?: string }): Promise<void> {
    const fullKey = this.buildKey(key, options?.namespace);
    await this.l1.del(fullKey);
    if (this.l2) await this.l2.del(fullKey);
    this.stats.deletes++;
    this.stats.size = this.l1.size;
  }

  /**
   * Invalidate all keys matching a prefix.
   */
  async invalidateByPrefix(prefix: string): Promise<number> {
    const pattern = `${prefix}*`;
    const keys = await this.l1.keys(pattern);

    for (const k of keys) {
      await this.l1.del(k);
      if (this.l2) await this.l2.del(k);
    }

    this.stats.deletes += keys.length;
    this.stats.size = this.l1.size;
    log.debug('Invalidated by prefix', { prefix, count: keys.length });
    return keys.length;
  }

  /**
   * Invalidate all keys associated with a tag.
   */
  async invalidateByTag(tag: string): Promise<number> {
    const tagKeys = this.tags.get(tag);
    if (!tagKeys || tagKeys.size === 0) return 0;

    let count = 0;
    for (const key of tagKeys) {
      await this.l1.del(key);
      if (this.l2) await this.l2.del(key);
      count++;
    }

    this.tags.delete(tag);
    this.stats.deletes += count;
    this.stats.size = this.l1.size;
    log.debug('Invalidated by tag', { tag, count });
    return count;
  }

  /**
   * Flush all cache data.
   */
  async flush(): Promise<void> {
    await this.l1.flush();
    if (this.l2) await this.l2.flush();
    this.tags.clear();
    this.stats.size = 0;
    log.info('Cache flushed');
  }

  /**
   * Get cache statistics.
   */
  getStats(): Readonly<CacheStats> {
    this.stats.size = this.l1.size;
    return { ...this.stats };
  }

  /**
   * Reset statistics counters.
   */
  resetStats(): void {
    this.stats = {
      hits: 0,
      misses: 0,
      sets: 0,
      deletes: 0,
      evictions: 0,
      size: this.l1.size,
      hitRate: 0,
    };
  }

  /**
   * Shutdown — stop cleanup timer.
   */
  shutdown(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    log.debug('CacheManager shutdown');
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  private buildKey(key: string, namespace?: string): string {
    return namespace ? `${namespace}:${key}` : key;
  }

  private updateHitRate(): void {
    const total = this.stats.hits + this.stats.misses;
    this.stats.hitRate = total > 0 ? this.stats.hits / total : 0;
  }

  private async cleanup(): Promise<void> {
    // Trigger lazy expiration by scanning keys — the L1 get() handles
    // expiration automatically, so we just need to touch known keys.
    const allKeys = await this.l1.keys('*');
    let expired = 0;
    for (const key of allKeys) {
      const result = await this.l1.get(key);
      if (result === null) expired++;
    }
    if (expired > 0) {
      log.debug('Cache cleanup', { expired, remaining: allKeys.length - expired });
    }
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: CacheManager | null = null;

export function getCacheManager(options?: {
  maxL1Size?: number;
  l2Backend?: CacheBackend;
}): CacheManager {
  if (!_instance) {
    _instance = new CacheManager(options);
  }
  return _instance;
}

export function resetCacheManager(): void {
  if (_instance) {
    _instance.shutdown();
    _instance = null;
  }
}
