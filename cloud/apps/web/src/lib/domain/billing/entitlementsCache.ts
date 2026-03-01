/**
 * Entitlements Cache — In-process cache for org entitlements (60-120s TTL).
 *
 * Reduces DB reads by 30-60% for high-frequency API calls that resolve
 * entitlements on every request.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { resolveEntitlements, type Entitlements, type PlanName, type PlanStatus } from '@/lib/api/entitlements';

// ---------------------------------------------------------------------------
// Cache Configuration
// ---------------------------------------------------------------------------

const DEFAULT_TTL_MS = 60_000; // 60 seconds
const MAX_TTL_MS = 120_000;   // 120 seconds
const MAX_CACHE_SIZE = 10_000;

interface CacheEntry {
  entitlements: Entitlements;
  expiresAt: number;
}

// ---------------------------------------------------------------------------
// Cache Store (module-level singleton)
// ---------------------------------------------------------------------------

const cache = new Map<string, CacheEntry>();
let lastPruneAt = Date.now();
const PRUNE_INTERVAL_MS = 30_000;

function cacheKey(orgId: string): string {
  return `ent:${orgId}`;
}

function pruneExpired(): void {
  const now = Date.now();
  if (now - lastPruneAt < PRUNE_INTERVAL_MS) return;
  lastPruneAt = now;

  for (const [key, entry] of cache) {
    if (entry.expiresAt <= now) {
      cache.delete(key);
    }
  }
}

function evictIfFull(): void {
  if (cache.size < MAX_CACHE_SIZE) return;

  // Evict oldest entries (by expiry)
  const entries = [...cache.entries()].sort((a, b) => a[1].expiresAt - b[1].expiresAt);
  const evictCount = Math.ceil(MAX_CACHE_SIZE * 0.1);
  for (let i = 0; i < evictCount && i < entries.length; i++) {
    const entry = entries[i];
    if (entry) {
      cache.delete(entry[0]);
    }
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Resolve entitlements with caching. Uses in-process memory cache with TTL.
 * Falls back to direct DB query on cache miss.
 */
export async function resolveEntitlementsCached(
  admin: SupabaseClient,
  orgId: string,
  planHint?: { plan: PlanName; planStatus: PlanStatus },
  ttlMs: number = DEFAULT_TTL_MS
): Promise<Entitlements> {
  const key = cacheKey(orgId);
  const now = Date.now();

  // Check cache
  const cached = cache.get(key);
  if (cached && cached.expiresAt > now) {
    return cached.entitlements;
  }

  // Cache miss — fetch from DB
  const entitlements = await resolveEntitlements(admin, orgId, planHint);

  // Store in cache
  pruneExpired();
  evictIfFull();

  const effectiveTtl = Math.min(Math.max(ttlMs, 10_000), MAX_TTL_MS);
  cache.set(key, {
    entitlements,
    expiresAt: now + effectiveTtl
  });

  return entitlements;
}

/**
 * Invalidate cached entitlements for an org. Call after plan changes
 * (e.g., Stripe webhook updates).
 */
export function invalidateEntitlementsCache(orgId: string): void {
  cache.delete(cacheKey(orgId));
}

/**
 * Clear the entire entitlements cache.
 */
export function clearEntitlementsCache(): void {
  cache.clear();
}

/**
 * Get cache stats for monitoring.
 */
export function getEntitlementsCacheStats(): {
  size: number;
  maxSize: number;
  ttlMs: number;
} {
  return {
    size: cache.size,
    maxSize: MAX_CACHE_SIZE,
    ttlMs: DEFAULT_TTL_MS
  };
}
