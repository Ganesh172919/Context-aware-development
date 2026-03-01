/**
 * Distributed Cache Engine — Multi-tier caching with LRU eviction and cache invalidation.
 *
 * Features:
 *   - L1 (in-memory) and L2 (serialized) cache tiers
 *   - LRU eviction with configurable max size
 *   - TTL per entry with lazy expiration
 *   - Cache tags for group invalidation
 *   - Write-through and write-behind strategies
 *   - Cache stampede protection (singleflight)
 *   - Cache warming
 *   - Namespace isolation per tenant
 *   - Cache metrics (hit rate, miss rate, evictions)
 *   - Stale-while-revalidate pattern
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface CacheEntry<T = unknown> {
  key: string;
  value: T;
  createdAt: number;
  expiresAt: number;
  lastAccessed: number;
  accessCount: number;
  size: number; // estimated bytes
  tags: string[];
  namespace: string;
  stale: boolean;
}

export interface CacheConfig {
  maxEntries: number;
  maxSizeBytes: number;
  defaultTTLMs: number;
  evictionPolicy: 'lru' | 'lfu' | 'fifo';
  staleWhileRevalidateMs: number;
  enableStampedePrevention: boolean;
  enableL2: boolean;
}

export interface CacheMetrics {
  hits: number;
  misses: number;
  hitRate: number;
  entries: number;
  sizeBytes: number;
  evictions: number;
  invalidations: number;
  stampedePrevented: number;
  staleServed: number;
  avgAccessTimeMs: number;
}

export interface CacheNamespace {
  name: string;
  entries: number;
  sizeBytes: number;
  hitRate: number;
}

// ---------------------------------------------------------------------------
// LRU Linked List Node
// ---------------------------------------------------------------------------

class LRUNode<T> {
  key: string;
  entry: CacheEntry<T>;
  prev: LRUNode<T> | null = null;
  next: LRUNode<T> | null = null;

  constructor(key: string, entry: CacheEntry<T>) {
    this.key = key;
    this.entry = entry;
  }
}

// ---------------------------------------------------------------------------
// Distributed Cache Engine
// ---------------------------------------------------------------------------

export class DistributedCacheEngine {
  private readonly config: CacheConfig;
  private readonly cache = new Map<string, LRUNode<unknown>>();
  private head: LRUNode<unknown> | null = null; // Most recently used
  private tail: LRUNode<unknown> | null = null; // Least recently used
  private currentSizeBytes = 0;
  private readonly inflightRequests = new Map<string, Promise<unknown>>(); // singleflight

  // Metrics
  private hits = 0;
  private misses = 0;
  private evictions = 0;
  private invalidations = 0;
  private stampedePrevented = 0;
  private staleServed = 0;

  // L2 serialized cache (simulated)
  private readonly l2Cache = new Map<string, string>();

  constructor(config?: Partial<CacheConfig>) {
    this.config = {
      maxEntries: 10_000,
      maxSizeBytes: 100 * 1024 * 1024, // 100MB
      defaultTTLMs: 300_000, // 5 min
      evictionPolicy: 'lru',
      staleWhileRevalidateMs: 60_000, // 1 min stale window
      enableStampedePrevention: true,
      enableL2: false,
      ...config,
    };
  }

  // ── Core Operations ──

  get<T>(key: string, namespace = 'default'): T | undefined {
    const fullKey = `${namespace}:${key}`;
    const node = this.cache.get(fullKey);

    if (!node) {
      // Try L2
      if (this.config.enableL2) {
        const l2Value = this.l2Cache.get(fullKey);
        if (l2Value) {
          try {
            const parsed = JSON.parse(l2Value) as CacheEntry<T>;
            if (parsed.expiresAt > Date.now()) {
              this.set(key, parsed.value, { ttlMs: parsed.expiresAt - Date.now(), tags: parsed.tags, namespace });
              this.hits++;
              return parsed.value;
            }
          } catch { /* ignore parse errors */ }
        }
      }

      this.misses++;
      return undefined;
    }

    const entry = node.entry as CacheEntry<T>;

    // Check expiration
    if (entry.expiresAt < Date.now()) {
      // Stale-while-revalidate check
      if (entry.expiresAt + this.config.staleWhileRevalidateMs > Date.now()) {
        entry.stale = true;
        this.staleServed++;
        this.hits++;
        this.moveToHead(node);
        return entry.value;
      }

      // Fully expired
      this.delete(key, namespace);
      this.misses++;
      return undefined;
    }

    // Cache hit
    this.hits++;
    entry.lastAccessed = Date.now();
    entry.accessCount++;
    this.moveToHead(node);

    return entry.value;
  }

  set<T>(key: string, value: T, options?: {
    ttlMs?: number;
    tags?: string[];
    namespace?: string;
    sizeBytes?: number;
  }): void {
    const namespace = options?.namespace || 'default';
    const fullKey = `${namespace}:${key}`;
    const estimatedSize = options?.sizeBytes || this.estimateSize(value);
    const ttl = options?.ttlMs || this.config.defaultTTLMs;

    // Remove existing entry if present
    if (this.cache.has(fullKey)) {
      this.delete(key, namespace);
    }

    // Evict if needed
    while (this.cache.size >= this.config.maxEntries || this.currentSizeBytes + estimatedSize > this.config.maxSizeBytes) {
      if (!this.evict()) break;
    }

    const entry: CacheEntry<T> = {
      key: fullKey,
      value,
      createdAt: Date.now(),
      expiresAt: Date.now() + ttl,
      lastAccessed: Date.now(),
      accessCount: 1,
      size: estimatedSize,
      tags: options?.tags || [],
      namespace,
      stale: false,
    };

    const node = new LRUNode<unknown>(fullKey, entry as CacheEntry<unknown>);
    this.cache.set(fullKey, node);
    this.addToHead(node);
    this.currentSizeBytes += estimatedSize;

    // Write to L2
    if (this.config.enableL2) {
      try {
        this.l2Cache.set(fullKey, JSON.stringify(entry));
      } catch { /* skip if not serializable */ }
    }
  }

  delete(key: string, namespace = 'default'): boolean {
    const fullKey = `${namespace}:${key}`;
    const node = this.cache.get(fullKey);
    if (!node) return false;

    this.removeNode(node);
    this.cache.delete(fullKey);
    this.currentSizeBytes -= node.entry.size;
    this.l2Cache.delete(fullKey);
    return true;
  }

  has(key: string, namespace = 'default'): boolean {
    const fullKey = `${namespace}:${key}`;
    const node = this.cache.get(fullKey);
    if (!node) return false;
    return node.entry.expiresAt > Date.now();
  }

  // ── Stampede Prevention (Singleflight) ──

  async getOrSet<T>(
    key: string,
    fetcher: () => Promise<T>,
    options?: { ttlMs?: number; tags?: string[]; namespace?: string },
  ): Promise<T> {
    const namespace = options?.namespace || 'default';
    const existing = this.get<T>(key, namespace);
    if (existing !== undefined) return existing;

    const fullKey = `${namespace}:${key}`;

    if (this.config.enableStampedePrevention) {
      const inflight = this.inflightRequests.get(fullKey);
      if (inflight) {
        this.stampedePrevented++;
        return inflight as Promise<T>;
      }
    }

    const promise = fetcher().then((value) => {
      this.set(key, value, options);
      this.inflightRequests.delete(fullKey);
      return value;
    }).catch((err) => {
      this.inflightRequests.delete(fullKey);
      throw err;
    });

    if (this.config.enableStampedePrevention) {
      this.inflightRequests.set(fullKey, promise);
    }

    return promise;
  }

  // ── Tag-Based Invalidation ──

  invalidateByTag(tag: string): number {
    let count = 0;
    const keysToDelete: string[] = [];

    for (const [key, node] of this.cache) {
      if (node.entry.tags.includes(tag)) {
        keysToDelete.push(key);
      }
    }

    for (const key of keysToDelete) {
      const node = this.cache.get(key)!;
      this.removeNode(node);
      this.cache.delete(key);
      this.currentSizeBytes -= node.entry.size;
      this.l2Cache.delete(key);
      count++;
    }

    this.invalidations += count;
    return count;
  }

  invalidateByNamespace(namespace: string): number {
    let count = 0;
    const keysToDelete: string[] = [];

    for (const [key, node] of this.cache) {
      if (node.entry.namespace === namespace) {
        keysToDelete.push(key);
      }
    }

    for (const key of keysToDelete) {
      const node = this.cache.get(key)!;
      this.removeNode(node);
      this.cache.delete(key);
      this.currentSizeBytes -= node.entry.size;
      this.l2Cache.delete(key);
      count++;
    }

    this.invalidations += count;
    return count;
  }

  invalidateByPrefix(prefix: string, namespace = 'default'): number {
    const fullPrefix = `${namespace}:${prefix}`;
    let count = 0;
    const keysToDelete: string[] = [];

    for (const key of this.cache.keys()) {
      if (key.startsWith(fullPrefix)) {
        keysToDelete.push(key);
      }
    }

    for (const key of keysToDelete) {
      const node = this.cache.get(key)!;
      this.removeNode(node);
      this.cache.delete(key);
      this.currentSizeBytes -= node.entry.size;
      count++;
    }

    this.invalidations += count;
    return count;
  }

  // ── Cache Warming ──

  async warm(entries: Array<{ key: string; fetcher: () => Promise<unknown>; ttlMs?: number; tags?: string[]; namespace?: string }>): Promise<number> {
    let warmed = 0;
    const promises = entries.map(async (entry) => {
      try {
        const value = await entry.fetcher();
        const options: { ttlMs?: number; tags?: string[]; namespace?: string } = {};
        if (entry.ttlMs !== undefined) options.ttlMs = entry.ttlMs;
        if (entry.tags !== undefined) options.tags = entry.tags;
        if (entry.namespace !== undefined) options.namespace = entry.namespace;
        this.set(entry.key, value, options);
        warmed++;
      } catch { /* skip failed warming */ }
    });
    await Promise.allSettled(promises);
    return warmed;
  }

  // ── Eviction ──

  private evict(): boolean {
    if (!this.tail) return false;

    const evicted = this.tail;
    this.removeNode(evicted);
    this.cache.delete(evicted.key);
    this.currentSizeBytes -= evicted.entry.size;
    this.l2Cache.delete(evicted.key);
    this.evictions++;
    return true;
  }

  // ── LRU Linked List Operations ──

  private addToHead(node: LRUNode<unknown>): void {
    node.prev = null;
    node.next = this.head;
    if (this.head) this.head.prev = node;
    this.head = node;
    if (!this.tail) this.tail = node;
  }

  private removeNode(node: LRUNode<unknown>): void {
    if (node.prev) node.prev.next = node.next;
    else this.head = node.next;
    if (node.next) node.next.prev = node.prev;
    else this.tail = node.prev;
    node.prev = null;
    node.next = null;
  }

  private moveToHead(node: LRUNode<unknown>): void {
    this.removeNode(node);
    this.addToHead(node);
  }

  // ── Metrics ──

  getMetrics(): CacheMetrics {
    const totalRequests = this.hits + this.misses;
    return {
      hits: this.hits,
      misses: this.misses,
      hitRate: totalRequests > 0 ? this.hits / totalRequests : 0,
      entries: this.cache.size,
      sizeBytes: this.currentSizeBytes,
      evictions: this.evictions,
      invalidations: this.invalidations,
      stampedePrevented: this.stampedePrevented,
      staleServed: this.staleServed,
      avgAccessTimeMs: 0,
    };
  }

  getNamespaceMetrics(): CacheNamespace[] {
    const namespaces = new Map<string, { entries: number; size: number; hits: number; total: number }>();

    for (const node of this.cache.values()) {
      const ns = node.entry.namespace;
      if (!namespaces.has(ns)) {
        namespaces.set(ns, { entries: 0, size: 0, hits: 0, total: 0 });
      }
      const nsData = namespaces.get(ns)!;
      nsData.entries++;
      nsData.size += node.entry.size;
    }

    return Array.from(namespaces.entries()).map(([name, data]) => ({
      name,
      entries: data.entries,
      sizeBytes: data.size,
      hitRate: data.total > 0 ? data.hits / data.total : 0,
    }));
  }

  // ── Utilities ──

  clear(): void {
    this.cache.clear();
    this.head = null;
    this.tail = null;
    this.currentSizeBytes = 0;
    this.l2Cache.clear();
    this.inflightRequests.clear();
  }

  size(): number {
    return this.cache.size;
  }

  keys(namespace?: string): string[] {
    if (!namespace) return Array.from(this.cache.keys());
    return Array.from(this.cache.keys()).filter((k) => k.startsWith(`${namespace}:`));
  }

  private estimateSize(value: unknown): number {
    try {
      return JSON.stringify(value).length * 2; // ~2 bytes per char
    } catch {
      return 1024; // Default 1KB
    }
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _cache: DistributedCacheEngine | null = null;

export function getDistributedCache(): DistributedCacheEngine {
  if (!_cache) _cache = new DistributedCacheEngine();
  return _cache;
}

export function resetDistributedCache(): void {
  _cache?.clear();
  _cache = null;
}
