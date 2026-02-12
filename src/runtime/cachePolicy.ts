import process from 'node:process';

export type CachePolicy = 'read-write' | 'read-only';

export function parseCachePolicyOrThrow(raw: string, source: string): CachePolicy {
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'read-write' || normalized === 'read-only') {
    return normalized;
  }
  throw new Error(`Invalid ${source} ${raw}; expected read-write|read-only`);
}

export function resolveCachePolicy(
  explicit?: string,
  env: NodeJS.ProcessEnv = process.env
): CachePolicy {
  if (explicit !== undefined) {
    return parseCachePolicyOrThrow(explicit, '--cache-policy');
  }
  const fromEnv = env.CAD_CACHE_POLICY;
  if (fromEnv && fromEnv.trim().length > 0) {
    return parseCachePolicyOrThrow(fromEnv, 'CAD_CACHE_POLICY');
  }
  return 'read-write';
}
