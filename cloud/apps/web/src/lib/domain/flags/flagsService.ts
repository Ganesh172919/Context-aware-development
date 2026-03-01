/**
 * Feature Flags Service — DB-backed feature flags with org-level overrides
 * and in-memory caching (60s TTL).
 */

import type { SupabaseClient } from '@supabase/supabase-js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface FeatureFlag {
  name: string;
  enabled: boolean;
  metadata: Record<string, unknown>;
}

type FlagCacheEntry = {
  flags: Map<string, FeatureFlag>;
  expiresAt: number;
};

// ---------------------------------------------------------------------------
// Cache (module-level)
// ---------------------------------------------------------------------------

const FLAG_CACHE_TTL_MS = 60_000;
const flagCache = new Map<string, FlagCacheEntry>();

function cacheKey(orgId: string | null): string {
  return orgId ?? '__global__';
}

// ---------------------------------------------------------------------------
// Read Flags
// ---------------------------------------------------------------------------

/**
 * Check if a feature flag is enabled for an org.
 * Looks up org-specific flag first, then falls back to global flag.
 */
export async function isFeatureEnabled(
  admin: SupabaseClient,
  flagName: string,
  orgId: string | null
): Promise<boolean> {
  // Check org-specific flag first
  if (orgId) {
    const orgFlags = await getOrgFlags(admin, orgId);
    const orgFlag = orgFlags.get(flagName);
    if (orgFlag) return orgFlag.enabled;
  }

  // Fall back to global flag
  const globalFlags = await getGlobalFlags(admin);
  const globalFlag = globalFlags.get(flagName);
  return globalFlag?.enabled ?? false;
}

/**
 * Get all flags for an org (merged with global defaults).
 */
export async function getEffectiveFlags(
  admin: SupabaseClient,
  orgId: string
): Promise<Map<string, FeatureFlag>> {
  const globalFlags = await getGlobalFlags(admin);
  const orgFlags = await getOrgFlags(admin, orgId);

  // Merge: org flags override global
  const merged = new Map(globalFlags);
  for (const [name, flag] of orgFlags) {
    merged.set(name, flag);
  }

  return merged;
}

// ---------------------------------------------------------------------------
// Internal: Cached flag loading
// ---------------------------------------------------------------------------

async function getGlobalFlags(admin: SupabaseClient): Promise<Map<string, FeatureFlag>> {
  return loadFlags(admin, null);
}

async function getOrgFlags(
  admin: SupabaseClient,
  orgId: string
): Promise<Map<string, FeatureFlag>> {
  return loadFlags(admin, orgId);
}

async function loadFlags(
  admin: SupabaseClient,
  orgId: string | null
): Promise<Map<string, FeatureFlag>> {
  const key = cacheKey(orgId);
  const now = Date.now();

  const cached = flagCache.get(key);
  if (cached && cached.expiresAt > now) return cached.flags;

  // Fetch from DB
  let query = admin
    .from('feature_flags')
    .select('flag_name,enabled,metadata');

  if (orgId === null) {
    query = query.is('org_id', null);
  } else {
    query = query.eq('org_id', orgId);
  }

  const { data, error } = await query;
  if (error) throw new Error(error.message);

  const flags = new Map<string, FeatureFlag>();
  for (const row of data ?? []) {
    const r = row as { flag_name: string; enabled: boolean; metadata: Record<string, unknown> };
    flags.set(r.flag_name, {
      name: r.flag_name,
      enabled: r.enabled,
      metadata: r.metadata ?? {}
    });
  }

  flagCache.set(key, { flags, expiresAt: now + FLAG_CACHE_TTL_MS });
  return flags;
}

// ---------------------------------------------------------------------------
// Write Flags
// ---------------------------------------------------------------------------

/**
 * Set a feature flag (org-specific or global).
 */
export async function setFeatureFlag(
  admin: SupabaseClient,
  flagName: string,
  enabled: boolean,
  orgId?: string | null,
  metadata?: Record<string, unknown>
): Promise<void> {
  const nowIso = new Date().toISOString();

  const { error } = await admin.from('feature_flags').upsert(
    {
      org_id: orgId ?? null,
      flag_name: flagName,
      enabled,
      metadata: metadata ?? {},
      updated_at: nowIso
    },
    { onConflict: 'org_id,flag_name' }
  );

  if (error) throw new Error(error.message);

  // Invalidate cache
  flagCache.delete(cacheKey(orgId ?? null));
}

/**
 * Clear the flag cache (e.g., after bulk updates).
 */
export function clearFlagCache(): void {
  flagCache.clear();
}
