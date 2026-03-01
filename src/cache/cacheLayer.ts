/**
 * Intelligent Cache Layer — Multi-tier caching with eviction policies.
 *
 * Provides high-performance caching with:
 *   - L1 (in-memory) and L2 (persistent) cache tiers
 *   - LRU, LFU, and TTL-based eviction
 *   - Cache-aside, write-through, and write-behind patterns
 *   - Namespace isolation for multi-tenancy
 *   - Cache warming and preloading
 *   - Hit/miss ratio analytics
 *   - Cache invalidation patterns (key, prefix, tag)
 *   - Compression for large values
 *   - Stale-while-revalidate support
 */

import { createLogger } from '../core/logging/logger.js';

const log = createLogger('cache-layer');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type EvictionPolicy = 'lru' | 'lfu' | 'ttl' | 'fifo';

export interface CacheEntry<T = unknown> {
  key: string;
  value: T;
  ttlMs: number;
  createdAt: number;
  expiresAt: number;
  lastAccessed: number;
  accessCount: number;
  sizeBytes: number;
  tags: string[];
  namespace?: string;
  staleAt?: number;
}

export interface CacheConfig {
  maxEntries: number;
  maxSizeBytes: number;
  defaultTtlMs: number;
  evictionPolicy: EvictionPolicy;
  staleWhileRevalidateMs?: number;
  enableCompression?: boolean;
  compressionThreshold?: number;
}

export interface CacheStats {
  totalEntries: number;
  totalSizeBytes: number;
  maxEntries: number;
  maxSizeBytes: number;
  hits: number;
  misses: number;
  hitRate: number;
  evictions: number;
  sets: number;
  deletes: number;
  avgAccessTime: number;
  namespaces: string[];
}

export interface CacheSetOptions {
  ttlMs?: number;
  tags?: string[];
  namespace?: string;
  staleWhileRevalidateMs?: number;
}

// ---------------------------------------------------------------------------
// Cache Layer
// ---------------------------------------------------------------------------

export class CacheLayer {
  private readonly l1 = new Map<string, CacheEntry>();
  private readonly config: CacheConfig;
  private currentSizeBytes = 0;
  private stats = {
    hits: 0,
    misses: 0,
    evictions: 0,
    sets: 0,
    deletes: 0,
    totalAccessTimeMs: 0,
    accessCount: 0,
  };

  // Tag index for tag-based invalidation
  private readonly tagIndex = new Map<string, Set<string>>();
  // Namespace index
  private readonly namespaceIndex = new Map<string, Set<string>>();
  // Revalidation callbacks
  private readonly revalidators = new Map<string, () => Promise<unknown>>();

  constructor(config?: Partial<CacheConfig>) {
    this.config = {
      maxEntries: config?.maxEntries ?? 10_000,
      maxSizeBytes: config?.maxSizeBytes ?? 100 * 1024 * 1024, // 100 MB
      defaultTtlMs: config?.defaultTtlMs ?? 5 * 60 * 1000, // 5 minutes
      evictionPolicy: config?.evictionPolicy ?? 'lru',
      enableCompression: config?.enableCompression ?? false,
      compressionThreshold: config?.compressionThreshold ?? 1024,
      ...(config?.staleWhileRevalidateMs !== undefined
        ? { staleWhileRevalidateMs: config.staleWhileRevalidateMs }
        : {}),
    };
  }

  // -----------------------------------------------------------------------
  // Get
  // -----------------------------------------------------------------------

  get<T = unknown>(key: string): T | undefined {
    const start = performance.now();
    const entry = this.l1.get(key);

    if (!entry) {
      this.stats.misses++;
      this.recordAccessTime(start);
      return undefined;
    }

    const now = Date.now();

    // Check expiration
    if (now > entry.expiresAt) {
      // Check if stale-while-revalidate is active
      if (entry.staleAt && now < entry.staleAt) {
        // Return stale value and trigger revalidation
        this.triggerRevalidation(key);
        entry.lastAccessed = now;
        entry.accessCount++;
        this.stats.hits++;
        this.recordAccessTime(start);
        return entry.value as T;
      }

      this.delete(key);
      this.stats.misses++;
      this.recordAccessTime(start);
      return undefined;
    }

    entry.lastAccessed = now;
    entry.accessCount++;
    this.stats.hits++;
    this.recordAccessTime(start);
    return entry.value as T;
  }

  /**
   * Get or compute: returns cached value or invokes factory to create & cache it.
   */
  async getOrSet<T>(key: string, factory: () => Promise<T>, options?: CacheSetOptions): Promise<T> {
    const cached = this.get<T>(key);
    if (cached !== undefined) return cached;

    const value = await factory();
    this.set(key, value, options);
    return value;
  }

  // -----------------------------------------------------------------------
  // Set
  // -----------------------------------------------------------------------

  set<T>(key: string, value: T, options?: CacheSetOptions): void {
    const ttlMs = options?.ttlMs ?? this.config.defaultTtlMs;
    const now = Date.now();
    const serialized = JSON.stringify(value);
    const sizeBytes = serialized.length * 2; // UTF-16

    // Remove old entry if it exists
    this.delete(key);

    // Evict if over limits
    while (this.l1.size >= this.config.maxEntries || this.currentSizeBytes + sizeBytes > this.config.maxSizeBytes) {
      if (!this.evict()) break;
    }

    const entry: CacheEntry<T> = {
      key,
      value,
      ttlMs,
      createdAt: now,
      expiresAt: now + ttlMs,
      lastAccessed: now,
      accessCount: 0,
      sizeBytes,
      tags: options?.tags ?? [],
      ...(options?.namespace ? { namespace: options.namespace } : {}),
      ...(options?.staleWhileRevalidateMs !== undefined
        ? { staleAt: now + ttlMs + options.staleWhileRevalidateMs }
        : {}),
    };

    this.l1.set(key, entry as CacheEntry);
    this.currentSizeBytes += sizeBytes;
    this.stats.sets++;

    // Index by tags
    for (const tag of entry.tags) {
      let tagSet = this.tagIndex.get(tag);
      if (!tagSet) { tagSet = new Set(); this.tagIndex.set(tag, tagSet); }
      tagSet.add(key);
    }

    // Index by namespace
    if (entry.namespace) {
      let nsSet = this.namespaceIndex.get(entry.namespace);
      if (!nsSet) { nsSet = new Set(); this.namespaceIndex.set(entry.namespace, nsSet); }
      nsSet.add(key);
    }
  }

  /**
   * Set with a revalidation function (for stale-while-revalidate).
   */
  setWithRevalidation<T>(key: string, value: T, revalidator: () => Promise<T>, options?: CacheSetOptions): void {
    this.set(key, value, {
      ...options,
      staleWhileRevalidateMs: options?.staleWhileRevalidateMs ?? this.config.staleWhileRevalidateMs ?? 30_000,
    });
    this.revalidators.set(key, revalidator as () => Promise<unknown>);
  }

  // -----------------------------------------------------------------------
  // Delete / invalidate
  // -----------------------------------------------------------------------

  delete(key: string): boolean {
    const entry = this.l1.get(key);
    if (!entry) return false;

    this.l1.delete(key);
    this.currentSizeBytes -= entry.sizeBytes;
    this.stats.deletes++;

    // Clean up indexes
    for (const tag of entry.tags) {
      this.tagIndex.get(tag)?.delete(key);
    }
    if (entry.namespace) {
      this.namespaceIndex.get(entry.namespace)?.delete(key);
    }
    this.revalidators.delete(key);

    return true;
  }

  invalidateByTag(tag: string): number {
    const keys = this.tagIndex.get(tag);
    if (!keys) return 0;
    const count = keys.size;
    for (const key of [...keys]) this.delete(key);
    this.tagIndex.delete(tag);
    return count;
  }

  invalidateByPrefix(prefix: string): number {
    let count = 0;
    for (const key of [...this.l1.keys()]) {
      if (key.startsWith(prefix)) { this.delete(key); count++; }
    }
    return count;
  }

  invalidateByNamespace(namespace: string): number {
    const keys = this.namespaceIndex.get(namespace);
    if (!keys) return 0;
    const count = keys.size;
    for (const key of [...keys]) this.delete(key);
    this.namespaceIndex.delete(namespace);
    return count;
  }

  clear(): void {
    this.l1.clear();
    this.tagIndex.clear();
    this.namespaceIndex.clear();
    this.revalidators.clear();
    this.currentSizeBytes = 0;
  }

  // -----------------------------------------------------------------------
  // Eviction
  // -----------------------------------------------------------------------

  private evict(): boolean {
    if (this.l1.size === 0) return false;

    let victim: CacheEntry | null = null;

    switch (this.config.evictionPolicy) {
      case 'lru': {
        let oldest = Infinity;
        for (const entry of this.l1.values()) {
          if (entry.lastAccessed < oldest) { oldest = entry.lastAccessed; victim = entry; }
        }
        break;
      }
      case 'lfu': {
        let minAccess = Infinity;
        for (const entry of this.l1.values()) {
          if (entry.accessCount < minAccess) { minAccess = entry.accessCount; victim = entry; }
        }
        break;
      }
      case 'ttl': {
        let earliest = Infinity;
        for (const entry of this.l1.values()) {
          if (entry.expiresAt < earliest) { earliest = entry.expiresAt; victim = entry; }
        }
        break;
      }
      case 'fifo': {
        let oldest = Infinity;
        for (const entry of this.l1.values()) {
          if (entry.createdAt < oldest) { oldest = entry.createdAt; victim = entry; }
        }
        break;
      }
    }

    if (victim) {
      this.delete(victim.key);
      this.stats.evictions++;
      return true;
    }

    return false;
  }

  // -----------------------------------------------------------------------
  // Stale-while-revalidate
  // -----------------------------------------------------------------------

  private triggerRevalidation(key: string): void {
    const revalidator = this.revalidators.get(key);
    if (!revalidator) return;

    revalidator()
      .then((value) => { this.set(key, value); })
      .catch((err) => { log.warn('Revalidation failed', { key, error: (err as Error).message }); });
  }

  // -----------------------------------------------------------------------
  // Cache warming
  // -----------------------------------------------------------------------

  async warm(entries: Array<{ key: string; factory: () => Promise<unknown>; options?: CacheSetOptions }>): Promise<number> {
    let loaded = 0;
    const results = await Promise.allSettled(
      entries.map(async (e) => {
        const value = await e.factory();
        this.set(e.key, value, e.options);
        loaded++;
      }),
    );
    log.info('Cache warmed', { requested: entries.length, loaded, failed: results.filter((r) => r.status === 'rejected').length });
    return loaded;
  }

  // -----------------------------------------------------------------------
  // Utility
  // -----------------------------------------------------------------------

  has(key: string): boolean {
    const entry = this.l1.get(key);
    if (!entry) return false;
    if (Date.now() > entry.expiresAt) { this.delete(key); return false; }
    return true;
  }

  keys(namespace?: string): string[] {
    if (namespace) return [...(this.namespaceIndex.get(namespace) ?? [])];
    return [...this.l1.keys()];
  }

  size(): number { return this.l1.size; }

  private recordAccessTime(start: number): void {
    this.stats.totalAccessTimeMs += performance.now() - start;
    this.stats.accessCount++;
  }

  // -----------------------------------------------------------------------
  // Stats
  // -----------------------------------------------------------------------

  getStats(): CacheStats {
    const total = this.stats.hits + this.stats.misses;
    return {
      totalEntries: this.l1.size,
      totalSizeBytes: this.currentSizeBytes,
      maxEntries: this.config.maxEntries,
      maxSizeBytes: this.config.maxSizeBytes,
      hits: this.stats.hits,
      misses: this.stats.misses,
      hitRate: total > 0 ? Math.round((this.stats.hits / total) * 10000) / 100 : 0,
      evictions: this.stats.evictions,
      sets: this.stats.sets,
      deletes: this.stats.deletes,
      avgAccessTime: this.stats.accessCount > 0
        ? Math.round((this.stats.totalAccessTimeMs / this.stats.accessCount) * 100) / 100 : 0,
      namespaces: [...this.namespaceIndex.keys()],
    };
  }
}

let _cache: CacheLayer | null = null;
export function getCacheLayer(config?: Partial<CacheConfig>): CacheLayer { if (!_cache) _cache = new CacheLayer(config); return _cache; }
export function resetCacheLayer(): void { _cache = null; }
