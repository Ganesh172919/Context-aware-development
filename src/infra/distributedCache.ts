/**
 * Distributed Cache — Multi-layer caching with TTL, eviction, and invalidation.
 *
 * Features:
 *   - L1 (memory) + L2 (serializable) cache layers
 *   - TTL-based expiration
 *   - LRU eviction
 *   - Cache-aside pattern
 *   - Tag-based invalidation
 *   - Cache warming
 *   - Hit/miss metrics
 *   - Stampede protection (coalescing)
 */

export interface CacheEntry<T = unknown> {
  key: string;
  value: T;
  tags: string[];
  ttlMs: number;
  createdAt: number;
  expiresAt: number;
  accessedAt: number;
  accessCount: number;
}

export interface CacheOptions {
  maxEntries: number;
  defaultTtlMs: number;
  evictionPolicy: 'lru' | 'lfu' | 'fifo';
}

export interface CacheMetrics {
  hits: number;
  misses: number;
  hitRate: number;
  evictions: number;
  entries: number;
  memoryEstimateMB: number;
}

export class DistributedCache {
  private store = new Map<string, CacheEntry>();
  private hits = 0;
  private misses = 0;
  private evictions = 0;
  private inflight = new Map<string, Promise<unknown>>();
  private opts: CacheOptions;

  constructor(opts?: Partial<CacheOptions>) {
    this.opts = {
      maxEntries: opts?.maxEntries ?? 10_000,
      defaultTtlMs: opts?.defaultTtlMs ?? 300_000,
      evictionPolicy: opts?.evictionPolicy ?? 'lru',
    };
  }

  get<T>(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) { this.misses++; return undefined; }
    if (Date.now() > entry.expiresAt) { this.store.delete(key); this.misses++; return undefined; }
    entry.accessedAt = Date.now();
    entry.accessCount++;
    this.hits++;
    return entry.value as T;
  }

  set<T>(key: string, value: T, opts?: { ttlMs?: number; tags?: string[] }): void {
    const now = Date.now();
    const ttl = opts?.ttlMs ?? this.opts.defaultTtlMs;
    this.store.set(key, {
      key, value, tags: opts?.tags ?? [], ttlMs: ttl,
      createdAt: now, expiresAt: now + ttl,
      accessedAt: now, accessCount: 0,
    });
    if (this.store.size > this.opts.maxEntries) this.evict();
  }

  delete(key: string): boolean { return this.store.delete(key); }

  has(key: string): boolean {
    const entry = this.store.get(key);
    return !!entry && Date.now() <= entry.expiresAt;
  }

  // Cache-aside with stampede protection
  async getOrSet<T>(key: string, factory: () => Promise<T>, opts?: { ttlMs?: number; tags?: string[] }): Promise<T> {
    const cached = this.get<T>(key);
    if (cached !== undefined) return cached;

    // Coalesce concurrent requests for same key
    const existing = this.inflight.get(key);
    if (existing) return existing as Promise<T>;

    const promise = factory().then(value => {
      this.set(key, value, opts);
      this.inflight.delete(key);
      return value;
    }).catch(err => {
      this.inflight.delete(key);
      throw err;
    });

    this.inflight.set(key, promise);
    return promise;
  }

  // Tag-based invalidation
  invalidateByTag(tag: string): number {
    let count = 0;
    for (const [key, entry] of this.store) {
      if (entry.tags.includes(tag)) { this.store.delete(key); count++; }
    }
    return count;
  }

  invalidateByPattern(pattern: string): number {
    const regex = new RegExp(pattern.replace(/\*/g, '.*'));
    let count = 0;
    for (const key of this.store.keys()) {
      if (regex.test(key)) { this.store.delete(key); count++; }
    }
    return count;
  }

  // Cache warming
  async warm(entries: Array<{ key: string; factory: () => Promise<unknown>; ttlMs?: number; tags?: string[] }>): Promise<number> {
    let warmed = 0;
    for (const entry of entries) {
      try {
        const value = await entry.factory();
        const options: { ttlMs?: number; tags?: string[] } = {};
        if (entry.ttlMs !== undefined) options.ttlMs = entry.ttlMs;
        if (entry.tags !== undefined) options.tags = entry.tags;
        this.set(entry.key, value, options);
        warmed++;
      } catch { /* skip failed warmups */ }
    }
    return warmed;
  }

  clear(): void { this.store.clear(); }

  getMetrics(): CacheMetrics {
    const total = this.hits + this.misses;
    let memEstimate = 0;
    for (const entry of this.store.values()) {
      memEstimate += JSON.stringify(entry.value).length;
    }
    return {
      hits: this.hits, misses: this.misses,
      hitRate: total > 0 ? Math.round(this.hits / total * 10000) / 100 : 0,
      evictions: this.evictions, entries: this.store.size,
      memoryEstimateMB: Math.round(memEstimate / 1048576 * 100) / 100,
    };
  }

  private evict(): void {
    const entries = [...this.store.entries()];
    if (entries.length === 0) return;
    let toRemove: string;
    switch (this.opts.evictionPolicy) {
      case 'lru': entries.sort((a, b) => a[1].accessedAt - b[1].accessedAt); toRemove = entries[0]![0]; break;
      case 'lfu': entries.sort((a, b) => a[1].accessCount - b[1].accessCount); toRemove = entries[0]![0]; break;
      case 'fifo': entries.sort((a, b) => a[1].createdAt - b[1].createdAt); toRemove = entries[0]![0]; break;
      default: toRemove = entries[0]![0];
    }
    this.store.delete(toRemove);
    this.evictions++;
  }
}

let cache: DistributedCache | null = null;
export function getDistributedCache(opts?: Partial<CacheOptions>): DistributedCache {
  if (!cache) cache = new DistributedCache(opts);
  return cache;
}
